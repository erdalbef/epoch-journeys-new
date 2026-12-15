import { describe, expect, it } from "vitest";
import { compareSupplierInformation } from "./compareSupplierInformation";
import { buildSupplierEnrichmentProposals } from "./buildSupplierEnrichmentProposals";

type Candidate =
  Parameters<typeof compareSupplierInformation>[0][number];

function candidate(
  field: Candidate["field"],
  value: string,
  sourceLine = 1,
): Candidate {
  return {
    field,
    value,
    sourceLine,
    attribution: "UNASSIGNED",
  };
}

function prepare(
  candidates: Candidate[],
  crm: Parameters<typeof compareSupplierInformation>[1] = {},
) {
  return buildSupplierEnrichmentProposals(
    compareSupplierInformation(candidates, crm).comparisons,
  );
}

describe("Read-only supplier enrichment proposals", () => {
  it("proposes missing tax registration information", () => {
    const result = prepare([
      candidate("taxNumber", "PT123456789"),
    ]);

    expect(result.proposals[0]).toMatchObject({
      field: "taxNumber",
      currentValue: null,
      reason: "MISSING_VALUE",
      verificationPolicy: "TAX_REGISTRATION",
    });

    expect(result.summary.missingValues).toBe(1);
  });

  it("preserves legal company name discrepancies", () => {
    const result = prepare(
      [candidate("legalName", "Fictional Legal Company")],
      { legalName: "Fictional Hotel Group" },
    );

    expect(result.proposals[0]).toMatchObject({
      field: "legalName",
      currentValue: "Fictional Hotel Group",
      reason: "POSSIBLE_CORRECTION",
      verificationPolicy: "LEGAL_IDENTITY",
    });

    expect(result.summary.possibleCorrections).toBe(1);
  });

  it("does not propose changes for matching information", () => {
    const result = prepare(
      [candidate("taxNumber", "PT 123 456 789")],
      { taxNumber: "PT123456789" },
    );

    expect(result.proposals).toEqual([]);
  });

  it("flags conflicting values rather than choosing one", () => {
    const result = prepare(
      [
        candidate("email", "office@example.com", 2),
        candidate("email", "sales@example.com", 3),
      ],
      { email: "office@example.com" },
    );

    expect(result.proposals[0]).toMatchObject({
      reason: "MULTIPLE_CANDIDATES",
      selectedCandidateIndex: null,
    });

    expect(result.proposals[0].candidates).toHaveLength(2);
    expect(result.summary.conflictingFields).toBe(1);
  });

  it("preserves evidence for repeated identical values", () => {
    const result = prepare([
      candidate("phone", "+351 123 456 789", 4),
      candidate("phone", "+351 123 456 789", 8),
    ]);

    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].reason).toBe("MISSING_VALUE");

    expect(
      result.proposals[0].candidates.map((item) => item.sourceLine),
    ).toEqual([4, 8]);
  });

  it("requires separate contact and address verification", () => {
    const result = prepare([
      candidate("email", "office@example.com"),
      candidate("phone", "+351 123 456 789"),
      candidate("website", "https://example.com"),
      candidate("address", "Fictional Street 12"),
      candidate("postalCode", "2495-417"),
    ]);

    const policies = Object.fromEntries(
      result.proposals.map((item) => [
        item.field,
        item.verificationPolicy,
      ]),
    );

    expect(policies).toEqual({
      address: "ADDRESS_OWNERSHIP",
      postalCode: "ADDRESS_OWNERSHIP",
      website: "OFFICIAL_WEBSITE",
      email: "CONTACT_OWNERSHIP_AND_PURPOSE",
      phone: "CONTACT_OWNERSHIP_AND_PURPOSE",
    });
  });

  it("does not invent information for empty extraction results", () => {
    const result = prepare([]);

    expect(result.proposals).toEqual([]);
    expect(result.summary).toEqual({
      missingValues: 0,
      possibleCorrections: 0,
      conflictingFields: 0,
    });
  });

  it("requires manual review and never authorizes writes", () => {
    const result = prepare([
      candidate("legalName", "Fictional Company", 12),
    ]);

    expect(result).toMatchObject({
      administratorReviewRequired: true,
      automaticAction: false,
      writeEnabled: false,
    });

    expect(result.proposals[0]).toMatchObject({
      selectedCandidateIndex: null,
      ownershipVerified: false,
      administratorReviewRequired: true,
      originalDocumentReviewRequired: true,
      automaticAction: false,
      writeEnabled: false,
      candidates: [{
        candidateIndex: 0,
        value: "Fictional Company",
        sourceLine: 12,
        attribution: "UNASSIGNED",
      }],
    });
  });
});
