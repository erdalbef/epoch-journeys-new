import "server-only";

import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { loadSupplierContractAmendmentEvidence } from "./loadSupplierContractAmendmentEvidence";
import { supplierAmendmentWritesEnabled } from "./supplierAmendmentReleaseGate";
import { isOperationalContactAmendmentField } from "./supplierLegalEntityReview";
import {
  supplierAmendmentApprovalInputSchema,
  validateSupplierAmendmentApproval,
} from "./validateSupplierAmendmentApproval";

const recordId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const field = z.enum([
  "legalName", "taxNumber", "address", "postalCode", "website", "email", "phone",
]);

export const supplierContractAmendmentApplyInputSchema =
  supplierAmendmentApprovalInputSchema.omit({ proposalId: true }).extend({
    supplierId: recordId,
    contractId: recordId,
    fieldName: field,
    expectedCurrentValue: z.string().max(2000).nullable(),
    expectedSupplierUpdatedAt: z.string().datetime(),
    sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
    sourceVersion: z.number().int().positive(),
    sourceUpdatedAt: z.string().datetime(),
  }).strict();

class AmendmentRejected extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function reject(code: string): never {
  throw new AmendmentRejected(code);
}

function failure(code: string) {
  return { ok: false as const, code, automaticAction: false as const, writeEnabled: false as const };
}

const contractSelect = {
  id: true,
  supplierId: true,
  title: true,
  version: true,
  updatedAt: true,
  originalFileName: true,
  documentUrl: true,
  fileSize: true,
} as const;

type ContractSnapshot = Prisma.SupplierContractGetPayload<{ select: typeof contractSelect }>;

function identicalContract(a: ContractSnapshot, b: ContractSnapshot) {
  return a.id === b.id && a.supplierId === b.supplierId &&
    a.title === b.title && a.version === b.version &&
    a.updatedAt.getTime() === b.updatedAt.getTime() &&
    a.originalFileName === b.originalFileName &&
    a.documentUrl === b.documentUrl && a.fileSize === b.fileSize;
}

// Stage 1G: existing server-only contact amendment service, still release-locked.
// The API MUST derive actorId from the authenticated, authorized session;
// never from request JSON. Recheck active administrator status in transaction.
// The gate stays closed until a separate controlled release.
export async function applySupplierContractAmendment(
  actorId: string,
  request: unknown,
) {
  if (!supplierAmendmentWritesEnabled()) return failure("WRITE_RELEASE_LOCKED");
  const parsed = supplierContractAmendmentApplyInputSchema.safeParse(request);
  if (!parsed.success || !recordId.safeParse(actorId).success) {
    return failure("INVALID_APPROVAL");
  }
  const input = parsed.data;
  // Identity and document addresses must not be written through the legacy profile path.
  if (!isOperationalContactAmendmentField(input.fieldName)) {
    return failure("LEGAL_ENTITY_REVIEW_REQUIRED");
  }

  try {
    const actor = await db.user.findUnique({
      where: { id: actorId }, select: { role: true, status: true },
    });
    if (actor?.role !== "ADMIN" || actor.status !== "ACTIVE") {
      return failure("ADMIN_REQUIRED");
    }
    // Pin all document metadata before re-reading the original evidence bytes.
    // The release review must verify that storage objects cannot be overwritten
    // in place without a contract metadata/version update.
    const before = await db.supplierContract.findFirst({
      where: { id: input.contractId, supplierId: input.supplierId },
      select: contractSelect,
    });
    if (!before?.documentUrl) return failure("SOURCE_NOT_FOUND");
    if (before.version !== input.sourceVersion ||
        before.updatedAt.toISOString() !== input.sourceUpdatedAt) {
      return failure("SOURCE_CHANGED");
    }

    const evidence = await loadSupplierContractAmendmentEvidence({
      supplierId: input.supplierId, contractId: input.contractId,
    });
    if (!evidence.ok) return failure(evidence.code);
    if (evidence.extractionLimited) return failure("EXTRACTION_LIMITED");
    if (evidence.sourceType !== "SUPPLIER_CONTRACT" ||
        evidence.supplierId !== input.supplierId ||
        evidence.sourceSupplierId !== input.supplierId ||
        evidence.sourceRecordId !== input.contractId ||
        evidence.sourceReference !== (before.originalFileName || before.title) ||
        evidence.sourceVersion !== input.sourceVersion ||
        evidence.sourceUpdatedAt.toISOString() !== input.sourceUpdatedAt ||
        evidence.sourceFingerprint !== input.sourceFingerprint) {
      return failure("SOURCE_CHANGED");
    }
    if (evidence.supplierUpdatedAt.toISOString() !== input.expectedSupplierUpdatedAt ||
        evidence.currentProfile[input.fieldName] !== input.expectedCurrentValue) {
      return failure("CRM_CHANGED");
    }

    const proposal = evidence.enrichment.proposals.find(p => p.field === input.fieldName);
    if (!proposal || proposal.currentValue !== input.expectedCurrentValue) {
      return failure("CANDIDATE_MISMATCH");
    }
    if (proposal.reason === "MULTIPLE_CANDIDATES") return failure("AMBIGUOUS_CANDIDATES");
    const candidates = proposal.candidates.map(c => ({
      candidateIndex: c.candidateIndex, value: c.value,
      sourceLine: c.sourceLine, attribution: c.attribution,
    }));
    const candidate = candidates.find(c => c.candidateIndex === input.candidateIndex);
    if (!candidate || candidate.value !== input.expectedValue) {
      return failure("CANDIDATE_MISMATCH");
    }

    // Validate BEFORE any persistence, using only server-derived candidate data.
    // Revalidate with the actual stored proposal and locked current values below.
    const approvalInput = {
      candidateIndex: input.candidateIndex, expectedValue: input.expectedValue,
      approved: input.approved, originalDocumentReviewed: input.originalDocumentReviewed,
      independentEvidenceReviewed: input.independentEvidenceReviewed,
      verificationMethod: input.verificationMethod, verificationReference: input.verificationReference,
    };
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 5 * 60_000);
    const source = {
      supplierId: input.supplierId, fieldName: input.fieldName,
      sourceType: "SUPPLIER_CONTRACT", sourceContractId: before.id,
      sourceFinanceDocumentId: null, sourceFingerprint: evidence.sourceFingerprint,
      sourceReference: evidence.sourceReference,
    };
    const draft = {
      ...source, status: "PENDING", currentValue: proposal.currentValue,
      candidateValues: candidates, expectedSupplierUpdatedAt: evidence.supplierUpdatedAt,
      expiresAt, preparedById: actorId,
    };
    const snapshot = {
      supplierId: input.supplierId, currentValue: proposal.currentValue,
      supplierUpdatedAt: evidence.supplierUpdatedAt,
      sourceSupplierId: evidence.sourceSupplierId,
      sourceType: evidence.sourceType, sourceRecordId: evidence.sourceRecordId,
      sourceFingerprint: evidence.sourceFingerprint,
    };
    const checked = validateSupplierAmendmentApproval(
      { ...approvalInput, proposalId: "transient-preview" },
      { ...draft, id: "transient-preview" }, snapshot, now,
    );
    if (!checked.ok) return failure(checked.code);

    const result = await db.$transaction(async tx => {
      // All locks, source checks, the single-field CAS update and both audit
      // events share one serializable transaction. Any thrown error rolls back all.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${actorId} FOR SHARE`;
      const lockedActor = await tx.user.findUnique({
        where: { id: actorId }, select: { role: true, status: true },
      });
      if (lockedActor?.role !== "ADMIN" || lockedActor.status !== "ACTIVE") reject("ADMIN_REQUIRED");

      await tx.$queryRaw`SELECT "id" FROM "SupplierContract"
        WHERE "id" = ${input.contractId} AND "supplierId" = ${input.supplierId} FOR SHARE`;
      const latest = await tx.supplierContract.findFirst({
        where: { id: input.contractId, supplierId: input.supplierId }, select: contractSelect,
      });
      if (!latest || !identicalContract(before, latest)) reject("SOURCE_CHANGED");

      await tx.$queryRaw`SELECT "id" FROM "Supplier" WHERE "id" = ${input.supplierId} FOR UPDATE`;
      const supplier = await tx.supplier.findUnique({
        where: { id: input.supplierId },
        select: {
          id: true, updatedAt: true, legalName: true, taxNumber: true,
          address: true, postalCode: true, website: true, email: true, phone: true,
        },
      });
      if (!supplier || supplier.updatedAt.getTime() !== evidence.supplierUpdatedAt.getTime() ||
          supplier[input.fieldName] !== input.expectedCurrentValue) reject("CRM_CHANGED");

      // Retained legacy collision check (identity fields are now blocked before any reads).
      // A separate legal-entity writer must implement its own deduplication.
      // An identity collision requires manual review, not an automatic merge.
      // Shared group-level contact data is not treated as a unique identity.
      if (input.fieldName === "legalName" || input.fieldName === "taxNumber") {
        const collision = input.fieldName === "taxNumber"
          ? await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Supplier"
              WHERE "id" <> ${supplier.id} AND
                upper(regexp_replace("taxNumber", '[ .-]', '', 'g')) =
                upper(regexp_replace(${checked.selectedValue}, '[ .-]', '', 'g')) LIMIT 1`
          : await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Supplier"
              WHERE "id" <> ${supplier.id} AND
                lower(btrim(regexp_replace("legalName", '[[:space:]]+', ' ', 'g'))) =
                lower(btrim(regexp_replace(${checked.selectedValue}, '[[:space:]]+', ' ', 'g'))) LIMIT 1`;
        if (collision.length) reject("IDENTITY_COLLISION_REVIEW_REQUIRED");
      }

      const stored = await tx.supplierProfileAmendmentProposal.create({ data: draft });
      const approvedAt = new Date();
      const validated = validateSupplierAmendmentApproval(
        { ...approvalInput, proposalId: stored.id }, stored,
        { ...snapshot, supplierUpdatedAt: supplier.updatedAt, currentValue: supplier[input.fieldName] },
        approvedAt,
      );
      if (!validated.ok) reject(validated.code);

      await tx.supplierProfileAmendmentEvent.create({
        data: {
          ...source, proposalId: stored.id, actorId, eventType: "PROPOSED",
          previousValue: validated.previousValue, previousStatus: null, newStatus: "PENDING",
        },
      });
      const updatedAt = new Date(Math.max(approvedAt.getTime(), supplier.updatedAt.getTime() + 1));
      const updated = await tx.supplier.updateMany({
        where: {
          id: supplier.id, updatedAt: supplier.updatedAt,
          [input.fieldName]: validated.previousValue,
        },
        data: { [input.fieldName]: validated.selectedValue, updatedAt },
      });
      if (updated.count !== 1) reject("CRM_CHANGED");

      const verification = {
        sourceLine: validated.sourceLine,
        verificationMethod: validated.verificationMethod,
        verificationReference: validated.verificationReference,
        verificationStatus: validated.verificationStatus,
      };
      await tx.supplierProfileAmendmentProposal.update({
        where: { id: stored.id },
        data: {
          ...verification, status: "APPLIED",
          selectedValue: validated.selectedValue, approvedById: actorId, approvedAt,
        },
      });
      const event = await tx.supplierProfileAmendmentEvent.create({
        data: {
          ...source, ...verification, proposalId: stored.id, actorId, eventType: "APPLIED",
          previousValue: validated.previousValue, newValue: validated.selectedValue,
          previousStatus: "PENDING", newStatus: "APPLIED",
        },
      });
      return { proposalId: stored.id, eventId: event.id, updatedAt };
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 5000, timeout: 10000,
    });

    return {
      ok: true as const, ...result, supplierId: input.supplierId,
      fieldName: input.fieldName, automaticAction: false as const,
      independentVerificationPerformedBySystem: false as const,
    };
  } catch (error) {
    if (error instanceof AmendmentRejected) return failure(error.code);
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2034") {
      return failure("CONCURRENT_CHANGE_REVIEW_REQUIRED");
    }
    // Do not log document text, taxpayer identifiers, or internal DB errors.
    return failure("AMENDMENT_NOT_APPLIED");
  }
}
