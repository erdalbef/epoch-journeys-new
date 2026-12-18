import { z } from "zod";
import type { buildSupplierLegalEntityReview } from "./supplierLegalEntityReview";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const date = z.string().datetime();
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const candidate = z.object({
  field: z.enum(["legalName", "taxNumber", "address", "postalCode"]),
  value: z.string().min(2).max(180),
  candidateIndex: z.number().int().min(0).max(34),
  sourceLine: z.number().int().min(1).max(250),
  attribution: z.enum(["SUPPLIER_LABEL", "UNASSIGNED"]),
}).strict();
const role = z.enum(["CONTRACTING", "INVOICING"]);
const selected = z.object({ candidateIndex: z.number().int().min(0).max(34), expectedValue: z.string().min(2).max(180) }).strict();
export const legalEntitySourceSchema = z.object({
  supplierId: id, contractId: id, supplierUpdatedAt: date,
  sourceUpdatedAt: date, sourceVersion: z.number().int().positive(),
  sourceFingerprint: fingerprint, sourceReference: z.string().min(1).max(1000),
}).strict();
export const legalEntityDraftInputSchema = z.object({
  source: legalEntitySourceSchema,
  role,
  jurisdictionCode: z.string().regex(/^[A-Z]{2}$/),
  legalName: selected, vat: selected,
  invoiceAddress: selected.nullable(), invoicePostalCode: selected.nullable(),
  originalDocumentReviewed: z.literal(true),
  sameEntityEvidenceReviewed: z.literal(true),
}).strict();
const crmStatus = z.enum(["DRAFT", "VERIFIED", "RETIRED"]);
export const existingEntityMatchSchema = z.object({
  legalEntityId: id, legalName: z.string().min(1).max(250), entityStatus: crmStatus,
  taxRegistrationId: id, taxStatus: crmStatus, entityUpdatedAt: date, taxUpdatedAt: date,
  invoiceAddress: z.string().max(500).nullable(), invoicePostalCode: z.string().max(40).nullable(),
  roleAssignmentId: id.nullable(), roleStatus: crmStatus.nullable(),
}).strict().refine(x => (x.roleAssignmentId === null) === (x.roleStatus === null));
export type ExistingEntityMatch = z.infer<typeof existingEntityMatchSchema>;
export const draftApprovalSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("CREATE") }).strict(),
  z.object({ decision: z.literal("LINK"), legalEntityId: id, taxRegistrationId: id, entityUpdatedAt: date, taxUpdatedAt: date }).strict(),
]);
export const registerLegalEntityDraftInputSchema = z.object({
  input: legalEntityDraftInputSchema,
  approved: z.literal(true), approval: draftApprovalSchema,
}).strict();
export const legalEntityDraftRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("PREPARE"), supplierId: id, contractId: id }).strict(),
  z.object({ action: z.literal("CHECK"), input: legalEntityDraftInputSchema }).strict(),
  registerLegalEntityDraftInputSchema.extend({ action: z.literal("REGISTER") }).strict(),
  z.object({ action: z.literal("HISTORY"), supplierId: id }).strict(),
]);
export type LegalEntityDraftInput = z.infer<typeof legalEntityDraftInputSchema>;
export type LegalEntitySource = z.infer<typeof legalEntitySourceSchema>;
export type LegalEntityCandidate = z.infer<typeof candidate>;

// Schema's canonical VAT formula removes punctuation and the exact jurisdiction prefix.
// Never infer the country or assert registry validation. First release is VAT evidence only.
export function normalizeDraftVat(value: string, jurisdiction: string): string | null {
  if (!/^[A-Z]{2}$/.test(jurisdiction) || /[^A-Za-z0-9 .-]/.test(value)) return null;
  const upper = value.replace(/[ .-]/g, "").toUpperCase();
  if (/^[A-Z]{2}/.test(upper) && !upper.startsWith(jurisdiction)) return null;
  const number = upper.startsWith(jurisdiction) ? upper.slice(2) : upper;
  return /^[A-Z0-9]{5,30}$/.test(number) && /\d/.test(number) ? number : null;
}
function usable(v: string) {
  return !!v.trim() && !/[\u0000-\u001f\u007f]/.test(v);
}
export function deriveLegalEntityDraft(input: LegalEntityDraftInput, source: LegalEntitySource, review: ReturnType<typeof buildSupplierLegalEntityReview>) {
  if (Object.keys(source).some(k => source[k as keyof LegalEntitySource] !== input.source[k as keyof LegalEntitySource])) {
    return { ok: false as const, code: "SOURCE_CHANGED" };
  }
  if (review.suggestedRole !== input.role) return { ok: false as const, code: "ROLE_REVIEW_REQUIRED" };
  if (input.role !== "INVOICING" && (input.invoiceAddress || input.invoicePostalCode)) {
    return { ok: false as const, code: "ADDRESS_ROLE_MISMATCH" };
  }
  if (input.invoicePostalCode && (!input.invoiceAddress || input.invoicePostalCode.expectedValue.length > 40)) return { ok: false as const, code: "ADDRESS_ROLE_MISMATCH" };
  const choose = (choice: z.infer<typeof selected> | null, field: LegalEntityCandidate["field"]) =>
    choice ? review.candidates.find(c => c.field === field && c.candidateIndex === choice.candidateIndex &&
      c.value === choice.expectedValue && usable(c.value)) : null;
  const legalName = choose(input.legalName, "legalName");
  const vat = choose(input.vat, "taxNumber");
  const address = choose(input.invoiceAddress, "address");
  const postalCode = choose(input.invoicePostalCode, "postalCode");
  if (!legalName || !vat || input.invoiceAddress && !address || input.invoicePostalCode && !postalCode) {
    return { ok: false as const, code: "CANDIDATE_MISMATCH" };
  }
  const normalizedNumber = normalizeDraftVat(vat.value, input.jurisdictionCode);
  if (!normalizedNumber) return { ok: false as const, code: "VAT_REVIEW_REQUIRED" };
  return {
    ok: true as const,
    draft: {
      legalName: legalName.value.trim(), jurisdictionCode: input.jurisdictionCode,
      taxKind: "VAT" as const, taxNumber: vat.value.trim(), normalizedNumber,
      role: input.role, invoiceAddress: address?.value.trim() || null, invoicePostalCode: postalCode?.value.trim() || null,
      status: "DRAFT" as const,
    },
    evidence: [legalName, vat, ...(address ? [address] : []), ...(postalCode ? [postalCode] : [])],
  };
}
export type LegalEntityDraft = Extract<ReturnType<typeof deriveLegalEntityDraft>, { ok: true }>["draft"];

export const prepareLegalEntityDraftResponseSchema = z.object({
  ok: z.literal(true), source: legalEntitySourceSchema, suggestedRole: role.nullable(),
  candidates: z.array(candidate).max(35), extractionLimited: z.boolean(),
  writeEnabled: z.boolean(), verified: z.literal(false), automaticAction: z.literal(false),
}).strict().refine(d => new Set(d.candidates.map(c => c.candidateIndex)).size === d.candidates.length);
export const legalEntityDraftSchema = z.object({
  legalName: z.string(), jurisdictionCode: z.string(), taxKind: z.literal("VAT"), taxNumber: z.string(),
  normalizedNumber: z.string(), role, invoiceAddress: z.string().nullable(), invoicePostalCode: z.string().nullable(),
  status: z.literal("DRAFT"),
}).strict();
const duplicateSchema = z.object({
  kind: z.enum(["VAT_MATCH", "NAME_MATCH", "LEGACY_TAX_MATCH"]), id, name: z.string(), status: z.string(),
}).strict();
export const checkedLegalEntityDraftResponseSchema = z.object({
  ok: z.literal(true), source: legalEntitySourceSchema, draft: legalEntityDraftSchema,
  duplicates: z.array(duplicateSchema).max(31), truncated: z.boolean(),
  decision: z.enum(["CREATE", "LINK", "ALREADY_LINKED", "CONFLICT"]),
  reason: z.enum(["NO_MATCH", "EXACT_VAT_AND_NAME", "ROLE_EXISTS", "IDENTITY_CONFLICT", "RETIRED_RECORD", "ADDRESS_CONFLICT", "RESULT_LIMIT", "SOURCE_REFERENCE_LIMIT"]),
  existing: existingEntityMatchSchema.nullable(),
  eligibleForDraft: z.boolean(), writeEnabled: z.boolean(), verified: z.literal(false), automaticAction: z.literal(false),
}).strict().refine(d => d.eligibleForDraft === (d.decision === "CREATE" || d.decision === "LINK") &&
  (!d.writeEnabled || d.eligibleForDraft) &&
  (d.decision !== "CREATE" || (!d.duplicates.length && !d.truncated && d.existing === null)) &&
  (d.decision !== "LINK" || (!!d.existing && d.existing.roleAssignmentId === null && d.existing.entityStatus !== "RETIRED" && d.existing.taxStatus !== "RETIRED" && !d.truncated && d.duplicates.length === 1 && d.duplicates[0].kind === "VAT_MATCH")) &&
  (d.decision !== "ALREADY_LINKED" || !!d.existing?.roleAssignmentId));
export type CheckedLegalEntityDraft = z.infer<typeof checkedLegalEntityDraftResponseSchema>;
export type PreparedLegalEntityDraft = z.infer<typeof prepareLegalEntityDraftResponseSchema>;

export const registeredLegalEntityDraftResponseSchema = z.object({
  ok: z.literal(true), source: legalEntitySourceSchema, draft: legalEntityDraftSchema,
  legalEntityId: id, taxRegistrationId: id, roleAssignmentId: id,
  decision: z.enum(["CREATE","LINK"]), entityStatus: crmStatus, taxStatus: crmStatus,
  auditEventIds: z.array(id).min(1).max(3), verified: z.literal(false),
  automaticAction: z.literal(false), writeEnabled: z.literal(false),
}).strict().refine(d => new Set([d.legalEntityId, d.taxRegistrationId, d.roleAssignmentId, ...d.auditEventIds]).size === 3 + d.auditEventIds.length &&
  (d.decision === "CREATE" ? d.auditEventIds.length === 3 && d.entityStatus === "DRAFT" && d.taxStatus === "DRAFT" : d.auditEventIds.length === 1 && d.entityStatus !== "RETIRED" && d.taxStatus !== "RETIRED"));
export type RegisteredLegalEntityDraft = z.infer<typeof registeredLegalEntityDraftResponseSchema>;
