import { z } from "zod";
import { compareSupplierInformation } from "./compareSupplierInformation";

const recordId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);

const fieldSchema = z.enum([
  "legalName",
  "taxNumber",
  "address",
  "postalCode",
  "website",
  "email",
  "phone",
]);

const methodSchema = z.enum([
  "OFFICIAL_REGISTRY",
  "OFFICIAL_REGISTRATION_DOCUMENT",
  "OFFICIAL_WEBSITE",
  "DIRECT_SUPPLIER_CONFIRMATION",
]);

type Field = z.infer<typeof fieldSchema>;
type Method = z.infer<typeof methodSchema>;

const permittedMethods: Record<Field, readonly Method[]> = {
  legalName: [
    "OFFICIAL_REGISTRY",
    "OFFICIAL_REGISTRATION_DOCUMENT",
  ],
  taxNumber: [
    "OFFICIAL_REGISTRY",
    "OFFICIAL_REGISTRATION_DOCUMENT",
  ],
  address: [
    "OFFICIAL_REGISTRY",
    "OFFICIAL_REGISTRATION_DOCUMENT",
    "OFFICIAL_WEBSITE",
    "DIRECT_SUPPLIER_CONFIRMATION",
  ],
  postalCode: [
    "OFFICIAL_REGISTRY",
    "OFFICIAL_REGISTRATION_DOCUMENT",
    "OFFICIAL_WEBSITE",
    "DIRECT_SUPPLIER_CONFIRMATION",
  ],
  website: [
    "OFFICIAL_WEBSITE",
    "DIRECT_SUPPLIER_CONFIRMATION",
  ],
  email: [
    "OFFICIAL_WEBSITE",
    "DIRECT_SUPPLIER_CONFIRMATION",
  ],
  phone: [
    "OFFICIAL_WEBSITE",
    "DIRECT_SUPPLIER_CONFIRMATION",
  ],
};

const fingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/);

const evidenceText = z.string()
  .min(1)
  .max(500)
  .refine((value) =>
    value.trim().length > 0 &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );

export const supplierAmendmentApprovalInputSchema = z.object({
  proposalId: recordId,
  candidateIndex: z.number().int().nonnegative().max(100),
  expectedValue: evidenceText,
  approved: z.literal(true),
  originalDocumentReviewed: z.literal(true),
  independentEvidenceReviewed: z.literal(true),
  verificationMethod: methodSchema,
  verificationReference: evidenceText,
}).strict();

const candidateSchema = z.object({
  candidateIndex: z.number().int().nonnegative().max(100),
  value: evidenceText,
  sourceLine: z.number().int().min(1).max(250),
  attribution: z.enum(["SUPPLIER_LABEL", "UNASSIGNED"]),
}).strict();

const proposalSchema = z.object({
  id: recordId,
  supplierId: recordId,
  fieldName: fieldSchema,
  status: z.enum(["PENDING", "APPLIED", "REJECTED"]),
  currentValue: z.string().nullable(),
  candidateValues: z.array(candidateSchema).min(1).max(5)
    .refine((items) =>
      new Set(items.map((item) => item.candidateIndex)).size
        === items.length
    ),
  sourceType: z.enum(["SUPPLIER_CONTRACT", "FINANCE_DOCUMENT"]),
  sourceContractId: recordId.nullable(),
  sourceFinanceDocumentId: recordId.nullable(),
  sourceFingerprint: fingerprintSchema,
  expectedSupplierUpdatedAt: z.date(),
  expiresAt: z.date().nullable(),
}).refine((proposal) =>
  proposal.sourceType === "SUPPLIER_CONTRACT"
    ? proposal.sourceContractId !== null &&
      proposal.sourceFinanceDocumentId === null
    : proposal.sourceFinanceDocumentId !== null &&
      proposal.sourceContractId === null
);

const currentSchema = z.object({
  supplierId: recordId,
  currentValue: z.string().nullable(),
  supplierUpdatedAt: z.date(),
  sourceSupplierId: recordId,
  sourceType: z.enum(["SUPPLIER_CONTRACT", "FINANCE_DOCUMENT"]),
  sourceRecordId: recordId,
  sourceFingerprint: fingerprintSchema,
});

function reject(code: string) {
  return {
    ok: false as const,
    code,
    automaticAction: false as const,
    writeEnabled: false as const,
  };
}

// Pure validation only.
// Proposal and current evidence must be loaded by the server,
// never accepted as trusted values from the browser.
export function validateSupplierAmendmentApproval(
  request: unknown,
  storedProposal: unknown,
  currentEvidence: unknown,
  now: Date,
) {
  const input = supplierAmendmentApprovalInputSchema.safeParse(request);

  if (!input.success) {
    return reject("INVALID_APPROVAL");
  }

  const stored = proposalSchema.safeParse(storedProposal);

  if (!stored.success) {
    return reject("INVALID_STORED_PROPOSAL");
  }

  const current = currentSchema.safeParse(currentEvidence);

  if (!current.success) {
    return reject("INVALID_CURRENT_EVIDENCE");
  }

  const approval = input.data;
  const proposal = stored.data;
  const evidence = current.data;

  if (approval.proposalId !== proposal.id) {
    return reject("PROPOSAL_MISMATCH");
  }

  if (proposal.status !== "PENDING") {
    return reject("PROPOSAL_NOT_PENDING");
  }

  if (
    !Number.isFinite(now.getTime()) ||
    !proposal.expiresAt ||
    proposal.expiresAt.getTime() <= now.getTime()
  ) {
    return reject("PROPOSAL_EXPIRED");
  }

  if (
    evidence.supplierId !== proposal.supplierId ||
    evidence.sourceSupplierId !== proposal.supplierId
  ) {
    return reject("SUPPLIER_MISMATCH");
  }

  const sourceRecordId =
    proposal.sourceType === "SUPPLIER_CONTRACT"
      ? proposal.sourceContractId
      : proposal.sourceFinanceDocumentId;

  if (
    evidence.sourceType !== proposal.sourceType ||
    evidence.sourceRecordId !== sourceRecordId ||
    evidence.sourceFingerprint !== proposal.sourceFingerprint
  ) {
    return reject("SOURCE_CHANGED");
  }

  if (
    evidence.supplierUpdatedAt.getTime() !==
      proposal.expectedSupplierUpdatedAt.getTime() ||
    evidence.currentValue !== proposal.currentValue
  ) {
    return reject("CRM_CHANGED");
  }

  const candidate = proposal.candidateValues.find(
    (item) => item.candidateIndex === approval.candidateIndex,
  );

  if (!candidate || candidate.value !== approval.expectedValue) {
    return reject("CANDIDATE_MISMATCH");
  }

  if (!permittedMethods[proposal.fieldName].includes(
    approval.verificationMethod,
  )) {
    return reject("VERIFICATION_METHOD_NOT_ALLOWED");
  }

  const comparison = compareSupplierInformation(
    [{
      field: proposal.fieldName,
      value: candidate.value,
      sourceLine: candidate.sourceLine,
      attribution: candidate.attribution,
    }],
    {
      [proposal.fieldName]: evidence.currentValue,
    },
  );

  if (comparison.comparisons[0]?.status === "TEXT_MATCH") {
    return reject("NO_CHANGE_REQUIRED");
  }

  return {
    ok: true as const,
    proposalId: proposal.id,
    supplierId: proposal.supplierId,
    fieldName: proposal.fieldName,
    previousValue: evidence.currentValue,
    selectedValue: candidate.value,
    selectedCandidateIndex: candidate.candidateIndex,
    sourceType: proposal.sourceType,
    sourceContractId: proposal.sourceContractId,
    sourceFinanceDocumentId: proposal.sourceFinanceDocumentId,
    sourceFingerprint: proposal.sourceFingerprint,
    sourceLine: candidate.sourceLine,
    verificationMethod: approval.verificationMethod,
    verificationReference: approval.verificationReference.trim(),
    verificationStatus: "ADMIN_VERIFIED" as const,
    expectedSupplierUpdatedAt: evidence.supplierUpdatedAt,
    independentVerificationPerformedBySystem: false as const,
    automaticAction: false as const,
    writeEnabled: false as const,
  };
}
