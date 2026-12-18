import "server-only";

import type { Prisma } from "@prisma/client";
import { draftRegistrationSourceAllowed, draftRegistrationAllowed } from "./supplierLegalEntityDraftPilot";
import { db } from "@/lib/db";
import { loadSupplierContractAmendmentEvidence } from "./loadSupplierContractAmendmentEvidence";
import {
  deriveLegalEntityDraft, legalEntitySourceSchema,
  prepareLegalEntityDraftResponseSchema, checkedLegalEntityDraftResponseSchema,
  type LegalEntityDraftInput, type CheckedLegalEntityDraft, type LegalEntityDraft, type LegalEntitySource, existingEntityMatchSchema,
} from "./supplierLegalEntityDraft";

function fail(code: string) { return { ok: false as const, code, writeEnabled: false as const }; }

// Always reload server-owned original evidence; never trust a browser's extraction or fingerprint.
export async function prepareEvidence(supplierId: string, contractId: string) {
  const evidence = await loadSupplierContractAmendmentEvidence({ supplierId, contractId });
  if (!evidence.ok) return fail(evidence.code);
  if (evidence.supplierId !== supplierId || evidence.sourceSupplierId !== supplierId ||
      evidence.sourceRecordId !== contractId || evidence.sourceType !== "SUPPLIER_CONTRACT") {
    return fail("SOURCE_CHANGED");
  }
  const source = legalEntitySourceSchema.safeParse({
    supplierId, contractId, supplierUpdatedAt: evidence.supplierUpdatedAt.toISOString(),
    sourceUpdatedAt: evidence.sourceUpdatedAt.toISOString(), sourceVersion: evidence.sourceVersion,
    sourceFingerprint: evidence.sourceFingerprint, sourceReference: evidence.sourceReference,
  });
  if (!source.success) return fail("INVALID_EVIDENCE");
  return { ok: true as const, source: source.data, review: evidence.legalEntityReview,
    extractionLimited: evidence.extractionLimited, verificationDocumentKind: evidence.verificationDocumentKind };
}

export async function prepareSupplierLegalEntityDraft(supplierId: string, contractId: string) {
  const e = await prepareEvidence(supplierId, contractId);
  if (!e.ok) return e;
  const result = prepareLegalEntityDraftResponseSchema.safeParse({
    ok: true, source: e.source, suggestedRole: e.review.suggestedRole,
    candidates: e.review.candidates, extractionLimited: e.extractionLimited,
    writeEnabled: draftRegistrationSourceAllowed(e.source), verified: false, automaticAction: false,
  });
  return result.success ? result.data : fail("INVALID_EVIDENCE");
}

export async function checkSupplierLegalEntityDraft(input: LegalEntityDraftInput) {
  const e = await prepareEvidence(input.source.supplierId, input.source.contractId);
  if (!e.ok) return e;
  if (e.extractionLimited) return fail("EXTRACTION_LIMITED");
  const derived = deriveLegalEntityDraft(input, e.source, e.review);
  if (!derived.ok) return fail(derived.code);
  const d = derived.draft;

  const outcome = await resolveLegalEntityDraftDecision(db, e.source, d);
  const { duplicates, truncated, decision, reason, existing } = outcome;
  const eligibleForDraft = decision === "CREATE" || decision === "LINK";
  const result = checkedLegalEntityDraftResponseSchema.safeParse({
    ok: true, source: e.source, draft: d, duplicates, truncated, decision, reason, existing,
    eligibleForDraft,
    writeEnabled: eligibleForDraft && draftRegistrationAllowed(e.source, d, decision), verified: false, automaticAction: false,
  });
  return result.success ? result.data : fail("INVALID_DUPLICATE_RESPONSE");
}

// Reused by the final write transaction; the preview is never trusted as authorization.
export async function findLegalEntityDraftMatches(client: Pick<Prisma.TransactionClient, "$queryRaw">, d: LegalEntityDraft) {
  // One parameterized SELECT gives the identity check a single database snapshot.
  // Include every status, including inactive/draft records and legacy suppliers.
  // A matching legacy tax number is a review blocker, not evidence of ownership.
  type Match = CheckedLegalEntityDraft["duplicates"][number];
  const matches = await client.$queryRaw<Match[]>`
    WITH vat_matches AS (
      SELECT 'VAT_MATCH' AS kind, e.id, e."legalName" AS name, e.status::text AS status
      FROM "SupplierLegalEntityTaxRegistration" t
      JOIN "SupplierLegalEntity" e ON e.id = t."legalEntityId"
      WHERE t."jurisdictionCode" = ${d.jurisdictionCode}
        AND t."taxKind" = 'VAT' AND t."normalizedNumber" = ${d.normalizedNumber}
      ORDER BY e.id LIMIT 2
    ), name_matches AS (
      SELECT 'NAME_MATCH' AS kind, e.id, e."legalName" AS name, e.status::text AS status
      FROM "SupplierLegalEntity" e
      WHERE lower(regexp_replace(btrim(e."legalName"), '[[:space:]]+', ' ', 'g'))
          = lower(regexp_replace(btrim(${d.legalName}), '[[:space:]]+', ' ', 'g'))
        AND NOT EXISTS (SELECT 1 FROM vat_matches v WHERE v.id = e.id)
      ORDER BY e.id LIMIT 11
    ), legacy_matches AS (
      SELECT 'LEGACY_TAX_MATCH' AS kind, s.id, s.name, 'LEGACY_SUPPLIER' AS status
      FROM "Supplier" s
      WHERE upper(regexp_replace(btrim(COALESCE(s."taxNumber", '')), '[[:space:].-]', '', 'g'))
        IN (${d.normalizedNumber}, ${d.jurisdictionCode + d.normalizedNumber})
      ORDER BY s.id LIMIT 11
    )
    SELECT * FROM vat_matches
    UNION ALL SELECT * FROM name_matches
    UNION ALL SELECT * FROM legacy_matches
    ORDER BY kind, id
  `;
  const truncated = matches.filter(m => m.kind === "NAME_MATCH").length > 10 ||
    matches.filter(m => m.kind === "LEGACY_TAX_MATCH").length > 10 ||
    matches.filter(m => m.kind === "VAT_MATCH").length > 1;
  return { matches, truncated };
}


type Decision = Pick<CheckedLegalEntityDraft, "decision" | "reason" | "existing" | "duplicates" | "truncated">;
const comparable = (v: string) => v.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
const sameAddress = (selected: string | null, stored: string | null) =>
  selected === null || stored !== null && comparable(selected) === comparable(stored);

// Identical resolver for preview and serializable write transaction; no automatic merge.
export async function resolveLegalEntityDraftDecision(client: Pick<Prisma.TransactionClient, "$queryRaw">,
  source: LegalEntitySource, draft: LegalEntityDraft): Promise<Decision> {
  const { matches, truncated } = await findLegalEntityDraftMatches(client, draft);
  const result = (decision: Decision["decision"], reason: Decision["reason"], existing: Decision["existing"] = null): Decision =>
    ({ decision, reason, existing, duplicates: matches, truncated });
  if (truncated) return result("CONFLICT", "RESULT_LIMIT");
  if (source.sourceReference.length > 500) return result("CONFLICT", "SOURCE_REFERENCE_LIMIT");
  if (!matches.length) return result("CREATE", "NO_MATCH");
  // A name-only, legacy tax, multiple or conflicting match is not sufficient to link.
  if (matches.length !== 1 || matches[0].kind !== "VAT_MATCH") return result("CONFLICT", "IDENTITY_CONFLICT");
  type Raw = Omit<NonNullable<Decision["existing"]>, "entityUpdatedAt" | "taxUpdatedAt"> &
    { entityUpdatedAt: Date; taxUpdatedAt: Date };
  const rows = await client.$queryRaw<Raw[]>`
    SELECT e.id AS "legalEntityId",e."legalName",e.status::text AS "entityStatus",
      t.id AS "taxRegistrationId",t.status::text AS "taxStatus",e."updatedAt" AS "entityUpdatedAt",t."updatedAt" AS "taxUpdatedAt",
      e."invoiceAddress",e."invoicePostalCode",r.id AS "roleAssignmentId",r.status::text AS "roleStatus"
    FROM "SupplierLegalEntityTaxRegistration" t
    JOIN "SupplierLegalEntity" e ON e.id=t."legalEntityId"
    LEFT JOIN "SupplierLegalEntityRoleAssignment" r ON r."legalEntityId"=e.id
      AND r."supplierId"=${source.supplierId} AND r.role=${draft.role}::"SupplierLegalEntityRole"
    WHERE e.id=${matches[0].id} AND t."jurisdictionCode"=${draft.jurisdictionCode}
      AND t."taxKind"='VAT' AND t."normalizedNumber"=${draft.normalizedNumber}
    LIMIT 2
  `;
  if (rows.length !== 1 || !(rows[0].entityUpdatedAt instanceof Date) || !(rows[0].taxUpdatedAt instanceof Date)) return result("CONFLICT", "IDENTITY_CONFLICT");
  const parsed = existingEntityMatchSchema.safeParse({ ...rows[0],
    entityUpdatedAt: rows[0].entityUpdatedAt.toISOString(), taxUpdatedAt: rows[0].taxUpdatedAt.toISOString() });
  if (!parsed.success) return result("CONFLICT", "IDENTITY_CONFLICT");
  const existing = parsed.data;
  if (existing.entityStatus === "RETIRED" || existing.taxStatus === "RETIRED" || existing.roleStatus === "RETIRED") return result("CONFLICT", "RETIRED_RECORD", existing);
  if (comparable(existing.legalName) !== comparable(draft.legalName)) return result("CONFLICT", "IDENTITY_CONFLICT", existing);
  if (draft.role === "INVOICING" && (!sameAddress(draft.invoiceAddress, existing.invoiceAddress) ||
      !sameAddress(draft.invoicePostalCode, existing.invoicePostalCode))) return result("CONFLICT", "ADDRESS_CONFLICT", existing);
  if (existing.roleAssignmentId) return result("ALREADY_LINKED", "ROLE_EXISTS", existing);
  return result("LINK", "EXACT_VAT_AND_NAME", existing);
}
