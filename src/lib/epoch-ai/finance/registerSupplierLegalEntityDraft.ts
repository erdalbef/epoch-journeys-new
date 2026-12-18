import "server-only";

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  deriveLegalEntityDraft, registerLegalEntityDraftInputSchema, registeredLegalEntityDraftResponseSchema,
} from "./supplierLegalEntityDraft";
import { resolveLegalEntityDraftDecision, prepareEvidence } from "./supplierLegalEntityDraftService";
import { draftRegistrationAllowed, draftRegistrationSourceAllowed, legalEntityDraftWritesEnabled } from "./supplierLegalEntityDraftPilot";

const id = /^[A-Za-z0-9_-]{1,100}$/;
const select = { id: true, supplierId: true, title: true, version: true, updatedAt: true,
  originalFileName: true, documentUrl: true, fileSize: true, storedFileName: true,
  mimeType: true, status: true, replacedAt: true } as const;
type Contract = Prisma.SupplierContractGetPayload<{ select: typeof select }>;
function sameContract(a: Contract, b: Contract) {
  return a.id === b.id && a.supplierId === b.supplierId && a.title === b.title &&
    a.version === b.version && a.updatedAt.getTime() === b.updatedAt.getTime() &&
    a.originalFileName === b.originalFileName && a.documentUrl === b.documentUrl &&
    a.fileSize === b.fileSize && a.storedFileName === b.storedFileName &&
    a.mimeType === b.mimeType && a.status === b.status &&
    a.replacedAt?.getTime() === b.replacedAt?.getTime();
}
function fail(code: string) { return { ok: false as const, code, writeEnabled: false as const }; }
class Rejected extends Error {
  constructor(readonly code: string) { super(code); }
}
function reject(code: string): never { throw new Rejected(code); }
type Returned = { id: string; status?: string };
function assertInserted(rows: Returned[], expected: string, status: boolean) {
  if (rows.length !== 1 || rows[0].id !== expected || status && rows[0].status !== "DRAFT") reject("WRITE_VERIFICATION_FAILED");
}

// Only the authenticated API calls this service. Approval cannot authorize
// verification, existing-record updates, a different supplier, or a payment role.
export async function registerSupplierLegalEntityDraft(actorId: string, request: unknown) {
  if (!legalEntityDraftWritesEnabled()) return fail("WRITE_RELEASE_LOCKED");
  const parsed = registerLegalEntityDraftInputSchema.safeParse(request);
  if (!parsed.success || !id.test(actorId)) return fail("INVALID_APPROVAL");
  const { input, approval } = parsed.data;
  const { source } = input;
  if (!draftRegistrationSourceAllowed(source)) return fail("PILOT_SCOPE_REQUIRED");

  let transactionStarted = false;
  try {
    const actor = await db.user.findUnique({ where: { id: actorId }, select: { role: true, status: true } });
    if (actor?.role !== "ADMIN" || actor.status !== "ACTIVE") return fail("ADMIN_REQUIRED");
    const before = await db.supplierContract.findFirst({
      where: { id: source.contractId, supplierId: source.supplierId }, select,
    });
    if (!before?.documentUrl) return fail("SOURCE_NOT_FOUND");
    if (before.status !== "ACTIVE" || before.replacedAt || before.version !== source.sourceVersion ||
        before.updatedAt.toISOString() !== source.sourceUpdatedAt ||
        (before.originalFileName || before.title) !== source.sourceReference) return fail("SOURCE_CHANGED");

    // Reload and hash the actual private original through the existing checked loader.
    const evidence = await prepareEvidence(source.supplierId, source.contractId);
    if (!evidence.ok) return fail(evidence.code);
    if (evidence.extractionLimited) return fail("EXTRACTION_LIMITED");
    const derived = deriveLegalEntityDraft(input, evidence.source, evidence.review);
    if (!derived.ok) return fail(derived.code);
    const draft = derived.draft;
    if (!draftRegistrationAllowed(evidence.source, draft, approval.decision)) return fail("PILOT_SCOPE_REQUIRED");

    const legalEntityId = approval.decision === "LINK" ? approval.legalEntityId : randomUUID();
    const taxRegistrationId = approval.decision === "LINK" ? approval.taxRegistrationId : randomUUID();
    const roleAssignmentId = randomUUID();
    const auditEventIds = approval.decision === "LINK" ? [randomUUID()] : [randomUUID(), randomUUID(), randomUUID()];
    const attestation = {
      sourceVersion: source.sourceVersion, sourceUpdatedAt: source.sourceUpdatedAt,
      supplierUpdatedAt: source.supplierUpdatedAt, originalDocumentReviewed: true,
      sameEntityEvidenceReviewed: true, explicitlyApprovedDraft: true,
      verificationPerformed: false,
    };

    // Creation or linking and its immutable audit events share one serializable
    // transaction. No source metadata, supplier, hotel group, contract, payable,
    // or contact data is changed. No transaction retry on ambiguous outcomes.
    transactionStarted = true;
    return await db.$transaction(async tx => {
      if (!draftRegistrationAllowed(evidence.source, draft, approval.decision)) reject("WRITE_RELEASE_LOCKED");
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${actorId} FOR SHARE`;
      const lockedActor = await tx.user.findUnique({ where: { id: actorId }, select: { role: true, status: true } });
      if (lockedActor?.role !== "ADMIN" || lockedActor.status !== "ACTIVE") reject("ADMIN_REQUIRED");

      await tx.$queryRaw`SELECT "id" FROM "SupplierContract"
        WHERE "id" = ${source.contractId} AND "supplierId" = ${source.supplierId} FOR SHARE`;
      const latest = await tx.supplierContract.findFirst({
        where: { id: source.contractId, supplierId: source.supplierId }, select,
      });
      if (!latest || !sameContract(before, latest)) reject("SOURCE_CHANGED");

      await tx.$queryRaw`SELECT "id" FROM "Supplier" WHERE "id" = ${source.supplierId} FOR SHARE`;
      const supplier = await tx.supplier.findUnique({ where: { id: source.supplierId }, select: { id: true, updatedAt: true } });
      if (!supplier || supplier.updatedAt.toISOString() !== source.supplierUpdatedAt) reject("CRM_CHANGED");

      if (approval.decision === "LINK") {
        await tx.$queryRaw`SELECT "id" FROM "SupplierLegalEntity" WHERE "id"=${approval.legalEntityId} FOR SHARE`;
        await tx.$queryRaw`SELECT "id" FROM "SupplierLegalEntityTaxRegistration" WHERE "id"=${approval.taxRegistrationId} AND "legalEntityId"=${approval.legalEntityId} FOR SHARE`;
      }
      const outcome = await resolveLegalEntityDraftDecision(tx, evidence.source, draft);
      if (outcome.decision !== approval.decision) reject("DUPLICATE_REVIEW_REQUIRED");
      if (approval.decision === "LINK" && (!outcome.existing ||
          outcome.existing.legalEntityId !== approval.legalEntityId ||
          outcome.existing.taxRegistrationId !== approval.taxRegistrationId ||
          outcome.existing.entityUpdatedAt !== approval.entityUpdatedAt ||
          outcome.existing.taxUpdatedAt !== approval.taxUpdatedAt)) reject("EXISTING_IDENTITY_CHANGED");

      // Parameterized SQL deliberately uses the exact already-applied schema;
      // no client generation or schema change is necessary for the pilot.
      if (approval.decision === "CREATE") {
      const entity = await tx.$queryRaw<Returned[]>`
        INSERT INTO "SupplierLegalEntity"
        ("id","legalName","invoiceAddress","invoicePostalCode","status","createdById","updatedAt")
        VALUES (${legalEntityId},${draft.legalName},${draft.invoiceAddress},${draft.invoicePostalCode},'DRAFT',${actorId},CURRENT_TIMESTAMP)
        RETURNING id,status::text AS status`;
      assertInserted(entity, legalEntityId, true);
      const tax = await tx.$queryRaw<Returned[]>`
        INSERT INTO "SupplierLegalEntityTaxRegistration"
        ("id","legalEntityId","jurisdictionCode","taxKind","taxNumber","normalizedNumber","status","createdById","updatedAt")
        VALUES (${taxRegistrationId},${legalEntityId},${draft.jurisdictionCode},'VAT',${draft.taxNumber},${draft.normalizedNumber},'DRAFT',${actorId},CURRENT_TIMESTAMP)
        RETURNING id,status::text AS status`;
      assertInserted(tax, taxRegistrationId, true);
      }
      const role = await tx.$queryRaw<Returned[]>`
        INSERT INTO "SupplierLegalEntityRoleAssignment"
        ("id","supplierId","legalEntityId","role","status","createdById","updatedAt")
        VALUES (${roleAssignmentId},${source.supplierId},${legalEntityId},${draft.role}::"SupplierLegalEntityRole",'DRAFT',${actorId},CURRENT_TIMESTAMP)
        RETURNING id,status::text AS status`;
      assertInserted(role, roleAssignmentId, true);

      const entitySnapshot = JSON.stringify({ legalName: draft.legalName, invoiceAddress: draft.invoiceAddress,
        invoicePostalCode: draft.invoicePostalCode, status: "DRAFT", ...attestation,
        evidence: derived.evidence.filter(c => c.field !== "taxNumber") });
      const taxSnapshot = JSON.stringify({ jurisdictionCode: draft.jurisdictionCode, taxKind: "VAT",
        taxNumber: draft.taxNumber, normalizedNumber: draft.normalizedNumber, status: "DRAFT", ...attestation,
        evidence: derived.evidence.filter(c => c.field === "taxNumber") });
      const roleSnapshot = JSON.stringify({ supplierId: source.supplierId, role: draft.role, status: "DRAFT",
        ...attestation, documentRoleCandidate: evidence.review.suggestedRole,
        ...(approval.decision === "LINK" ? { linkedExistingEntity: true, legalEntityId, taxRegistrationId,
          existingEntityStatus: outcome.existing?.entityStatus, existingTaxStatus: outcome.existing?.taxStatus,
          entityUpdatedAt: approval.entityUpdatedAt, taxUpdatedAt: approval.taxUpdatedAt, evidence: derived.evidence } : {}) });
      const audit = approval.decision === "CREATE" ? await tx.$queryRaw<Returned[]>`
        INSERT INTO "SupplierLegalEntityAuditEvent"
        ("id","legalEntityId","taxRegistrationId","roleAssignmentId","actorId","target","action","newValues","sourceContractId","sourceReference","sourceFingerprint")
        VALUES
          (${auditEventIds[0]},${legalEntityId},NULL,NULL,${actorId},'ENTITY','CREATED',${entitySnapshot}::jsonb,${source.contractId},${source.sourceReference},${source.sourceFingerprint}),
          (${auditEventIds[1]},${legalEntityId},${taxRegistrationId},NULL,${actorId},'TAX_REGISTRATION','CREATED',${taxSnapshot}::jsonb,${source.contractId},${source.sourceReference},${source.sourceFingerprint}),
          (${auditEventIds[2]},${legalEntityId},NULL,${roleAssignmentId},${actorId},'ROLE_ASSIGNMENT','CREATED',${roleSnapshot}::jsonb,${source.contractId},${source.sourceReference},${source.sourceFingerprint})
        RETURNING id` : await tx.$queryRaw<Returned[]>`
        INSERT INTO "SupplierLegalEntityAuditEvent"
        ("id","legalEntityId","roleAssignmentId","actorId","target","action","newValues","sourceContractId","sourceReference","sourceFingerprint")
        VALUES (${auditEventIds[0]},${legalEntityId},${roleAssignmentId},${actorId},'ROLE_ASSIGNMENT','CREATED',${roleSnapshot}::jsonb,${source.contractId},${source.sourceReference},${source.sourceFingerprint})
        RETURNING id`;
      if (audit.length !== auditEventIds.length || !auditEventIds.every(value => audit.some(row => row.id === value))) reject("WRITE_VERIFICATION_FAILED");
      return registeredLegalEntityDraftResponseSchema.parse({
        ok: true, source: evidence.source, draft, legalEntityId, taxRegistrationId, roleAssignmentId,
        auditEventIds, decision: approval.decision, entityStatus: outcome.existing?.entityStatus || "DRAFT",
        taxStatus: outcome.existing?.taxStatus || "DRAFT", verified: false, automaticAction: false, writeEnabled: false,
      });
    }, { isolationLevel: "Serializable", maxWait: 5000, timeout: 20000 });
  } catch (error) {
    if (error instanceof Rejected) return fail(error.code);
    const e = error as { code?: string; meta?: { code?: string } };
    if (e?.code === "P2002" || e?.meta?.code === "23505") return fail("DUPLICATE_REVIEW_REQUIRED");
    if (e?.code === "P2034" || ["40001", "40P01"].includes(e?.meta?.code || "")) return fail("CONCURRENT_CHANGE");
    // A connection failure may make commit outcome unknown. Do not resubmit.
    return fail(transactionStarted ? "SAVE_OUTCOME_UNKNOWN" : "EVIDENCE_READ_FAILED");
  }
}
