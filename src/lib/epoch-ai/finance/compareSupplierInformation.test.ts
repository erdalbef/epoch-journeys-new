import { describe, expect, it } from "vitest";

import { extractSupplierInformation }
  from "./extractSupplierInformation";

import { compareSupplierInformation }
  from "./compareSupplierInformation";

function extract(text: string) {
  return extractSupplierInformation(text).candidates;
}

describe("Read-only supplier CRM information comparison", () => {
  it("identifies missing CRM information", () => {
    const result = compareSupplierInformation(
      extract("VAT: PT123456789"),
      { taxNumber: null },
    );

    expect(result.comparisons[0]?.status)
      .toBe("NOT_RECORDED");

    expect(result.summary.notRecorded).toBe(1);
    expect(result.automaticAction).toBe(false);
  });

  it("treats blank CRM fields as not recorded", () => {
    const result = compareSupplierInformation(
      extract("Email: office@example.com"),
      { email: "   " },
    );

    expect(result.comparisons[0]?.status)
      .toBe("NOT_RECORDED");
  });

  it("recognizes equivalent tax number formatting", () => {
    const result = compareSupplierInformation(
      extract("VAT: PT 123 456 789"),
      { taxNumber: "PT123456789" },
    );

    expect(result.comparisons[0]?.status)
      .toBe("TEXT_MATCH");
  });

  it("does not assume tax country prefixes are equivalent", () => {
    const result = compareSupplierInformation(
      extract("VAT: PT123456789"),
      { taxNumber: "123456789" },
    );

    expect(result.comparisons[0]?.status)
      .toBe("POSSIBLE_DISCREPANCY");
  });

  it("recognizes equivalent telephone formatting", () => {
    const result = compareSupplierInformation(
      extract("Telephone: +351 210 123 456"),
      { phone: "+351210123456" },
    );

    expect(result.comparisons[0]?.status)
      .toBe("TEXT_MATCH");
  });

  it("detects a different legal company name", () => {
    const result = compareSupplierInformation(
      extract("Legal name: Fictional Hospitality LDA"),
      { legalName: "Fictional Travel Services" },
    );

    expect(result.comparisons[0]?.status)
      .toBe("POSSIBLE_DISCREPANCY");

    expect(result.summary.possibleDiscrepancies).toBe(1);

    expect(result.comparisons[0]?.currentValue)
      .toBe("Fictional Travel Services");
  });

  it("preserves spelling discrepancies for human review", () => {
    const result = compareSupplierInformation(
      extract("Legal name: Fictional Hospitallity LDA"),
      { legalName: "Fictional Hospitality LDA" },
    );

    expect(result.comparisons[0]?.status)
      .toBe("POSSIBLE_DISCREPANCY");
  });

  it("does not equate text matching with ownership verification", () => {
    const result = compareSupplierInformation(
      extract("VAT: PT123456789"),
      { taxNumber: "PT123456789" },
    );

    expect(result.comparisons[0]?.status)
      .toBe("TEXT_MATCH");

    expect(result.comparisons[0]?.attribution)
      .toBe("UNASSIGNED");

    expect(result.comparisons[0]?.ownershipVerified)
      .toBe(false);

    expect(result.supplierIdentityVerified).toBe(false);
    expect(result.administratorReviewRequired).toBe(true);
  });

  it("retains separate competing document candidates", () => {
    const result = compareSupplierInformation(
      extract([
        "VAT: PT123456789",
        "VAT: PT987654321",
      ].join("\n")),
      { taxNumber: "PT123456789" },
    );

    expect(result.comparisons).toHaveLength(2);
    expect(result.summary.textMatches).toBe(1);
    expect(result.summary.possibleDiscrepancies).toBe(1);

    expect(result.comparisons[1]?.sourceLine).toBe(2);
  });

  it("does not change the supplied CRM record", () => {
    const crm = Object.freeze({
      legalName: "Fictional Existing Company",
      taxNumber: null,
    });

    compareSupplierInformation(
      extract([
        "Legal name: Fictional New Company",
        "VAT: PT123456789",
      ].join("\n")),
      crm,
    );

    expect(crm.legalName)
      .toBe("Fictional Existing Company");

    expect(crm.taxNumber).toBeNull();
  });

  it("returns no comparisons when document evidence is absent", () => {
    const result = compareSupplierInformation(
      [],
      { legalName: "Fictional Hotel" },
    );

    expect(result.comparisons).toEqual([]);

    expect(result.summary).toEqual({
      notRecorded: 0,
      textMatches: 0,
      possibleDiscrepancies: 0,
    });
  });
});