import { z } from "zod";
import { compareSupplierInformation } from "./compareSupplierInformation";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const field = z.enum(["legalName", "taxNumber", "address", "postalCode", "website", "email", "phone"]);
const reason = z.enum(["MISSING_VALUE", "POSSIBLE_CORRECTION", "MULTIPLE_CANDIDATES"]);
const policy = z.enum(["LEGAL_IDENTITY", "TAX_REGISTRATION", "ADDRESS_OWNERSHIP", "OFFICIAL_WEBSITE", "CONTACT_OWNERSHIP_AND_PURPOSE"]);
const candidate = z.object({
  candidateIndex: z.number().int().min(0).max(100),
  value: z.string().min(1).max(500).refine(v => v.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(v)),
  sourceLine: z.number().int().min(1).max(250),
  attribution: z.enum(["SUPPLIER_LABEL", "UNASSIGNED"]),
}).strict();
const proposal = z.object({
  fieldName: field,
  currentValue: z.string().nullable(),
  reason,
  verificationPolicy: policy,
  candidateValues: z.array(candidate).min(1).max(5),
  selectedCandidateIndex: z.null(),
  ownershipVerified: z.literal(false),
  administratorReviewRequired: z.literal(true),
}).strict();
export type PreviewProposal = z.infer<typeof proposal>;
export type PreviewCandidate = z.infer<typeof candidate>;
const policies: Record<PreviewProposal["fieldName"], z.infer<typeof policy>> = {
  legalName: "LEGAL_IDENTITY", taxNumber: "TAX_REGISTRATION",
  address: "ADDRESS_OWNERSHIP", postalCode: "ADDRESS_OWNERSHIP",
  website: "OFFICIAL_WEBSITE", email: "CONTACT_OWNERSHIP_AND_PURPOSE", phone: "CONTACT_OWNERSHIP_AND_PURPOSE",
};
export function selectableCandidate(p: PreviewProposal, c: PreviewCandidate) {
  if (p.reason === "MULTIPLE_CANDIDATES") return false;
  return compareSupplierInformation([{
    field: p.fieldName, value: c.value, sourceLine: c.sourceLine, attribution: c.attribution,
  }], { [p.fieldName]: p.currentValue }).comparisons[0]?.status !== "TEXT_MATCH";
}
const schema = z.object({
  supplierId: id,
  expectedSupplierUpdatedAt: z.string().datetime(),
  source: z.object({ type: z.literal("SUPPLIER_CONTRACT"), contractId: id,
    reference: z.string().min(1).max(1000), version: z.number().int().positive(),
    updatedAt: z.string().datetime(), fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  }).strict(),
  proposals: z.array(proposal).max(7),
  summary: z.object({ missingValues: z.number().int().min(0).max(7),
    possibleCorrections: z.number().int().min(0).max(7), conflictingFields: z.number().int().min(0).max(7),
  }).strict(),
  originalDocumentReviewRequired: z.literal(true), independentEvidenceReviewRequired: z.literal(true),
  administratorReviewRequired: z.literal(true), supplierIdentityVerified: z.literal(false),
  proposalPersisted: z.literal(false), externalAiUsed: z.literal(false),
  automaticAction: z.literal(false), writeEnabled: z.literal(false),
}).strict().refine(data => {
  const ps = data.proposals;
  const indices = ps.flatMap(p => p.candidateValues.map(c => c.candidateIndex));
  if (new Set(ps.map(p => p.fieldName)).size !== ps.length || new Set(indices).size !== indices.length) return false;
  if (!ps.every(p => {
    const values = new Set(p.candidateValues.map(c => c.value.normalize("NFC").trim().replace(/\s+/g, " ")));
    const expected = values.size > 1 ? "MULTIPLE_CANDIDATES" : !p.currentValue?.trim() ? "MISSING_VALUE" : "POSSIBLE_CORRECTION";
    return p.reason === expected && p.verificationPolicy === policies[p.fieldName] &&
      (p.reason === "MULTIPLE_CANDIDATES" || p.candidateValues.some(c => selectableCandidate(p, c)));
  })) return false;
  return data.summary.missingValues === ps.filter(p => p.reason === "MISSING_VALUE").length &&
    data.summary.possibleCorrections === ps.filter(p => p.reason === "POSSIBLE_CORRECTION").length &&
    data.summary.conflictingFields === ps.filter(p => p.reason === "MULTIPLE_CANDIDATES").length;
});
export type AmendmentPreview = z.infer<typeof schema>;
export function parseSupplierAmendmentPreview(data: unknown, supplierId: string, contractId: string): AmendmentPreview | null {
  const parsed = schema.safeParse(data);
  return parsed.success && parsed.data.supplierId === supplierId && parsed.data.source.contractId === contractId ? parsed.data : null;
}
