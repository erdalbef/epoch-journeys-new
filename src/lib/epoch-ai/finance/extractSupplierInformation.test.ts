import { describe, expect, it } from "vitest";

import { extractSupplierInformation } from "./extractSupplierInformation";

describe("Local supplier information extraction", () => {
  it("extracts explicitly labelled supplier information", () => {
    const result = extractSupplierInformation([
      "Supplier legal name: Fictional Hotel Ltd",
      "Supplier VAT: PT123456789",
      "Supplier address: 10 Example Street",
      "Supplier postal code: 1234-567",
      "Supplier email: hotel@example.com",
      "Supplier telephone: +351 210 123 456",
      "Supplier website: https://example.com",
    ].join("\n"));

    expect(result.candidates).toHaveLength(7);

    expect(result.candidates.every(
      (candidate) => candidate.attribution === "SUPPLIER_LABEL",
    )).toBe(true);

    expect(result.supplierIdentityVerified).toBe(false);
    expect(result.automaticAction).toBe(false);
  });

  it("recognizes Portuguese tax information", () => {
    const result = extractSupplierInformation(
      "NIF 123456789",
    );

    expect(result.candidates).toContainEqual({
      field: "taxNumber",
      value: "123456789",
      attribution: "UNASSIGNED",
      sourceLine: 1,
    });
  });

  it("recognizes accented Portuguese labels", () => {
    const result = extractSupplierInformation(
      "C\u00f3digo Postal: 1234-567",
    );

    expect(result.candidates[0]?.field)
      .toBe("postalCode");
  });

  it("excludes explicitly labelled customer information", () => {
    const result = extractSupplierInformation([
      "Supplier VAT: PT123456789",
      "Customer VAT: BG987654321",
      "Customer email: buyer@example.com",
      "Cliente NIF: 999999999",
    ].join("\n"));

    expect(result.candidates).toHaveLength(1);
    expect(result.customerFieldsExcluded).toBe(3);
    expect(JSON.stringify(result))
      .not.toContain("BG987654321");
  });

  it("does not assign unlabelled ownership", () => {
    const result = extractSupplierInformation([
      "VAT: PT123456789",
      "VAT: BG987654321",
      "Email: contact@example.com",
    ].join("\n"));

    expect(result.candidates).toHaveLength(3);
    expect(result.candidates.every(
      (candidate) => candidate.attribution === "UNASSIGNED",
    )).toBe(true);
  });

  it("does not verify tax registration", () => {
    const result = extractSupplierInformation(
      "Supplier VAT: PT123456789",
    );

    expect(result.taxRegistrationVerified).toBe(false);
    expect(result.administratorReviewRequired).toBe(true);
  });

  it("rejects malformed contact and tax values", () => {
    const result = extractSupplierInformation([
      "VAT: unknown",
      "Telephone: 123",
      "Email: not-an-email",
      "Website: javascript:alert(1)",
      "Website: https://user:password@example.com",
      "Website: https://example.com?token=private",
    ].join("\n"));

    expect(result.candidates).toHaveLength(0);
  });

  it("does not extract bank or payment information", () => {
    const result = extractSupplierInformation([
      "IBAN: FICTIONAL-BANK-ACCOUNT",
      "Bank: Fictional Bank",
      "Total: EUR 1100",
    ].join("\n"));

    expect(result.candidates).toHaveLength(0);
  });

  it("retains the first source line for duplicate values", () => {
    const result = extractSupplierInformation([
      "Fictional invoice",
      "Supplier email: hotel@example.com",
      "Supplier email: hotel@example.com",
    ].join("\n"));

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].sourceLine).toBe(2);
  });

  it("limits the number of distinct candidates per field", () => {
    const result = extractSupplierInformation(
      Array.from(
        { length: 8 },
        (_, index) => `VAT: 12345678${index}`,
      ).join("\n"),
    );

    expect(result.candidates).toHaveLength(5);
    expect(result.candidateLimitReached).toBe(true);
  });

  it("limits the number of reviewed lines", () => {
    const result = extractSupplierInformation(
      Array(251).fill("Fictional text").join("\n")
      + "\nVAT: PT123456789",
    );

    expect(result.previewLimited).toBe(true);
    expect(result.candidates).toHaveLength(0);
  });

  it("recognizes a Portuguese company information footer", () => {
    const result = extractSupplierInformation([
      "FATURA",
      "Fictional Hospitality, LDA NIF: PT 123 456 789",
      "Rua Example, 12 1234-567 Example Portugal T: +351 210 123 456 F: +351 210 123 457 E: office@example.com",
    ].join("\n"));

    expect(result.candidates).toHaveLength(6);

    expect(result.candidates).toEqual(
      expect.arrayContaining([
        {
          field: "legalName",
          value: "Fictional Hospitality, LDA",
          attribution: "UNASSIGNED",
          sourceLine: 2,
        },
        {
          field: "taxNumber",
          value: "PT 123 456 789",
          attribution: "UNASSIGNED",
          sourceLine: 2,
        },
        {
          field: "address",
          value: "Rua Example, 12",
          attribution: "UNASSIGNED",
          sourceLine: 3,
        },
        {
          field: "postalCode",
          value: "1234-567",
          attribution: "UNASSIGNED",
          sourceLine: 3,
        },
        {
          field: "phone",
          value: "+351 210 123 456",
          attribution: "UNASSIGNED",
          sourceLine: 3,
        },
        {
          field: "email",
          value: "office@example.com",
          attribution: "UNASSIGNED",
          sourceLine: 3,
        },
      ]),
    );

    expect(JSON.stringify(result))
      .not.toContain("+351 210 123 457");

    expect(result.supplierIdentityVerified).toBe(false);
    expect(result.automaticAction).toBe(false);
  });

  it("does not attribute customer company blocks to suppliers", () => {
    const result = extractSupplierInformation([
      "Customer Fictional Buyer, LDA NIF: PT 987 654 321",
      "Rua Example, 12 1234-567 Example Portugal T: +351 210 123 456 E: buyer@example.com",
    ].join("\n"));

    expect(result.candidates).toHaveLength(0);
  });

  it("does not extract unrelated address blocks without company context", () => {
    const result = extractSupplierInformation([
      "FATURA",
      "Rua Example, 12 1234-567 Example Portugal T: +351 210 123 456 E: buyer@example.com",
    ].join("\n"));

    expect(result.candidates).toHaveLength(0);
  });

  it("does not guess ownership from an unlabelled number", () => {
    const result = extractSupplierInformation([
      "Fictional Hotel",
      "123456789",
      "987654321",
      "EUR 788.00",
    ].join("\n"));

    expect(result.candidates).toHaveLength(0);
  });

  it("does not collect unrelated contact information across blocks", () => {
    const result = extractSupplierInformation([
      "Fictional Hospitality, LDA NIF: PT 123 456 789",
      "Customer information",
      "Rua Example, 12 1234-567 Example Portugal T: +351 210 123 456 E: buyer@example.com",
    ].join("\n"));

    expect(result.candidates).toHaveLength(2);

    expect(result.candidates.some(
      (candidate) => candidate.field === "email",
    )).toBe(false);
  });

  it("does not invent information when no evidence exists", () => {
    const result = extractSupplierInformation(
      "Fictional hotel accommodation invoice",
    );

    expect(result.candidates).toHaveLength(0);
    expect(result.automaticAction).toBe(false);
  });
});