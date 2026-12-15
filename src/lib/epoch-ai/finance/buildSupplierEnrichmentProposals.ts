import type { compareSupplierInformation } from "./compareSupplierInformation";

type Comparison =
  ReturnType<typeof compareSupplierInformation>["comparisons"][number];

const allowedFields = [
  "legalName",
  "taxNumber",
  "address",
  "postalCode",
  "website",
  "email",
  "phone",
] as const;

type Field = typeof allowedFields[number];

type ProposalReason =
  | "MISSING_VALUE"
  | "POSSIBLE_CORRECTION"
  | "MULTIPLE_CANDIDATES";

const verificationPolicy: Record<Field, string> = {
  legalName: "LEGAL_IDENTITY",
  taxNumber: "TAX_REGISTRATION",
  address: "ADDRESS_OWNERSHIP",
  postalCode: "ADDRESS_OWNERSHIP",
  website: "OFFICIAL_WEBSITE",
  email: "CONTACT_OWNERSHIP_AND_PURPOSE",
  phone: "CONTACT_OWNERSHIP_AND_PURPOSE",
};

function candidateKey(value: string) {
  return value
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ");
}

export function buildSupplierEnrichmentProposals(
  comparisons: readonly Comparison[],
) {
  const proposals = allowedFields.flatMap((field) => {
    const rows = comparisons.filter(
      (row) => row.field === field,
    );

    if (
      rows.length === 0 ||
      rows.every((row) => row.status === "TEXT_MATCH")
    ) {
      return [];
    }

    const distinctValues = new Set(
      rows.map((row) => candidateKey(row.extractedValue)),
    );

    const currentValue = rows[0].currentValue;

    const reason: ProposalReason =
      distinctValues.size > 1
        ? "MULTIPLE_CANDIDATES"
        : !currentValue?.trim()
          ? "MISSING_VALUE"
          : "POSSIBLE_CORRECTION";

    return [{
      field,
      currentValue,
      reason,
      verificationPolicy: verificationPolicy[field],

      candidates: rows.map((row) => ({
        candidateIndex: row.candidateIndex,
        value: row.extractedValue,
        sourceLine: row.sourceLine,
        attribution: row.attribution,
      })),

      selectedCandidateIndex: null,
      ownershipVerified: false as const,
      administratorReviewRequired: true as const,
      originalDocumentReviewRequired: true as const,
      automaticAction: false as const,
      writeEnabled: false as const,
    }];
  });

  return {
    proposals,

    summary: {
      missingValues: proposals.filter(
        (item) => item.reason === "MISSING_VALUE",
      ).length,

      possibleCorrections: proposals.filter(
        (item) => item.reason === "POSSIBLE_CORRECTION",
      ).length,

      conflictingFields: proposals.filter(
        (item) => item.reason === "MULTIPLE_CANDIDATES",
      ).length,
    },

    method: "LOCAL_CRM_ENRICHMENT_PREVIEW" as const,
    administratorReviewRequired: true as const,
    automaticAction: false as const,
    writeEnabled: false as const,
  };
}
