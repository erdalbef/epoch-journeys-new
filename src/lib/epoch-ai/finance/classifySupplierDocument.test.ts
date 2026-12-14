import { describe, expect, it } from "vitest";

import { classifySupplierDocument } from "./classifySupplierDocument";

describe("Local supplier document classification", () => {
  it.each([
    ["Invoice No. INV-123", "INVOICE"],
    ["Fatura", "INVOICE"],
    ["Rechnung", "INVOICE"],
    ["Hotel Contract", "CONTRACT"],
    ["Quotation", "QUOTATION"],
    ["Fatura Proforma", "PROFORMA_INVOICE"],
    ["Nota de cr\u00e9dito", "CREDIT_NOTE"],
    ["Payment Receipt", "PAYMENT_RECEIPT"],
  ] as const)("recognizes %s", (heading, expected) => {
    const result = classifySupplierDocument(
      `${heading}\nFictional supplier`,
      "UNKNOWN",
    );

    expect(result.suggestedKind).toBe(expected);
    expect(result.classificationStatus).toBe("CANDIDATE");
    expect(result.automaticAction).toBe(false);
  });

  it("detects an invoice registered as a contract", () => {
    const result = classifySupplierDocument(
      "INVOICE\nExample Hotel\nTotal EUR 1100",
      "CONTRACT",
    );

    expect(result.suggestedKind).toBe("INVOICE");
    expect(result.registrationReview).toBe("POSSIBLE_MISMATCH");
    expect(result.administratorReviewRequired).toBe(true);
  });

  it("recognizes a consistent registered category", () => {
    const result = classifySupplierDocument(
      "Hotel Contract\nFictional terms",
      "CONTRACT",
    );

    expect(result.registrationReview)
      .toBe("CONSISTENT_CANDIDATE");

    expect(result.identityVerified).toBe(false);
  });

  it("does not guess when headings conflict", () => {
    const result = classifySupplierDocument(
      "CONTRACT\nINVOICE",
      "CONTRACT",
    );

    expect(result.suggestedKind).toBe("UNKNOWN");
    expect(result.classificationStatus).toBe("AMBIGUOUS");
  });

  it("does not classify empty text or incidental references", () => {
    for (const text of [
      "",
      "Hotel accommodation",
      "Payment is required after receipt of the invoice.",
    ]) {
      const result = classifySupplierDocument(text, "CONTRACT");

      expect(result.suggestedKind).toBe("UNKNOWN");
      expect(result.classificationStatus).toBe("NOT_ESTABLISHED");
    }
  });

  it("limits heading review and never verifies payment", () => {
    const text = Array(25).fill("Fictional text").join("\n");

    expect(
      classifySupplierDocument(
        text + "\nINVOICE",
        "CONTRACT",
      ).suggestedKind,
    ).toBe("UNKNOWN");

    const receipt = classifySupplierDocument(
      "Payment Receipt\nFictional payment",
      "PAYMENT_RECEIPT",
    );

    expect(receipt.paymentVerified).toBe(false);
    expect(receipt.automaticAction).toBe(false);
  });
});