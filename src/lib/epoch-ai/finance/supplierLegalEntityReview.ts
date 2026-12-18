import type { SupplierDocumentKind } from "./classifySupplierDocument";
import type { compareSupplierInformation } from "./compareSupplierInformation";
import type { buildSupplierEnrichmentProposals } from "./buildSupplierEnrichmentProposals";

type Comparison = ReturnType<typeof compareSupplierInformation>["comparisons"][number];
type Proposal = ReturnType<typeof buildSupplierEnrichmentProposals>["proposals"][number];

// Explicit allowlist: future fields never become amendments by default.
export function isOperationalContactAmendmentField(field: string): boolean {
  return field === "website" || field === "email" || field === "phone";
}

export function isLegalEntityEvidenceField(field: string): boolean {
  return field === "legalName" || field === "taxNumber" || field === "address" || field === "postalCode";
}

export function operationalContactComparisons(rows: readonly Comparison[]) {
  return rows.filter(row => isOperationalContactAmendmentField(row.field));
}

export function operationalContactProposals<T extends Pick<Proposal, "field" | "reason">>(proposals: readonly T[]) {
  const permitted = proposals.filter(p => isOperationalContactAmendmentField(p.field));
  return {
    proposals: permitted,
    summary: {
      missingValues: permitted.filter(p => p.reason === "MISSING_VALUE").length,
      possibleCorrections: permitted.filter(p => p.reason === "POSSIBLE_CORRECTION").length,
      conflictingFields: permitted.filter(p => p.reason === "MULTIPLE_CANDIDATES").length,
    },
  };
}

export function summarizeContactComparisons(rows: readonly Comparison[]) {
  const permitted = operationalContactComparisons(rows);
  return {
    notRecorded: permitted.filter(row => row.status === "NOT_RECORDED").length,
    textMatches: permitted.filter(row => row.status === "TEXT_MATCH").length,
    possibleDiscrepancies: permitted.filter(row => row.status === "POSSIBLE_DISCREPANCY").length,
  };
}

// Classification suggests review context, never a verified role or address ownership.
export function buildSupplierLegalEntityReview(rows: readonly Comparison[], classification: {
  suggestedKind: SupplierDocumentKind;
  classificationStatus: "CANDIDATE" | "AMBIGUOUS" | "NOT_ESTABLISHED";
} | null) {
  const kind = classification?.classificationStatus === "CANDIDATE" ? classification.suggestedKind : null;
  const suggestedRole = kind === "INVOICE" || kind === "PROFORMA_INVOICE" || kind === "CREDIT_NOTE"
    ? "INVOICING" as const
    : kind === "CONTRACT" || kind === "QUOTATION" ? "CONTRACTING" as const : null;
  return {
    suggestedRole,
    candidates: rows.filter(row => isLegalEntityEvidenceField(row.field)).map(row => ({
      field: row.field, value: row.extractedValue, candidateIndex: row.candidateIndex,
      sourceLine: row.sourceLine, attribution: row.attribution,
    })),
    roleVerified: false as const,
    paymentBeneficiaryVerified: false as const,
    addressOwnershipVerified: false as const,
    entityIdentityVerified: false as const,
    automaticAction: false as const,
    writeEnabled: false as const,
  };
}
