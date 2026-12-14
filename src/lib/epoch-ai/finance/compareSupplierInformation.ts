import type {
  SupplierInformationField,
  extractSupplierInformation,
} from "./extractSupplierInformation";

type Candidate =
  ReturnType<typeof extractSupplierInformation>["candidates"][number];

type CrmInformation = Partial<
  Record<SupplierInformationField, string | null>
>;

type ComparisonStatus =
  | "NOT_RECORDED"
  | "TEXT_MATCH"
  | "POSSIBLE_DISCREPANCY";

function normalize(
  field: SupplierInformationField,
  value: string,
): string {
  const text = value
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ");

  switch (field) {
    case "taxNumber":
      return text.toUpperCase().replace(/[ .-]/g, "");

    case "phone":
      return text.replace(/[ ().-]/g, "");

    case "email": {
      const separator = text.lastIndexOf("@");

      if (separator < 0) return text;

      return (
        text.slice(0, separator + 1) +
        text.slice(separator + 1).toLowerCase()
      );
    }

    case "website":
      return text;

    default:
      return text.toLowerCase();
  }
}

export function compareSupplierInformation(
  candidates: readonly Candidate[],
  crm: CrmInformation,
) {
  const comparisons = candidates.map(
    (candidate, candidateIndex) => {
      const currentValue = crm[candidate.field] ?? null;

      let status: ComparisonStatus;

      if (!currentValue?.trim()) {
        status = "NOT_RECORDED";
      } else if (
        normalize(candidate.field, currentValue) ===
        normalize(candidate.field, candidate.value)
      ) {
        status = "TEXT_MATCH";
      } else {
        status = "POSSIBLE_DISCREPANCY";
      }

      return {
        candidateIndex,
        field: candidate.field,
        extractedValue: candidate.value,
        currentValue,
        sourceLine: candidate.sourceLine,
        attribution: candidate.attribution,
        status,
        ownershipVerified: false as const,
        administratorReviewRequired: true as const,
        automaticAction: false as const,
      };
    },
  );

  return {
    comparisons,
    summary: {
      notRecorded: comparisons.filter(
        (item) => item.status === "NOT_RECORDED",
      ).length,

      textMatches: comparisons.filter(
        (item) => item.status === "TEXT_MATCH",
      ).length,

      possibleDiscrepancies: comparisons.filter(
        (item) => item.status === "POSSIBLE_DISCREPANCY",
      ).length,
    },

    supplierIdentityVerified: false as const,
    administratorReviewRequired: true as const,
    automaticAction: false as const,
  };
}