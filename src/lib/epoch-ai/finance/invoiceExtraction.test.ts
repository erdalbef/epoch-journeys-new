import { describe, expect, it } from "vitest";
import { validateInvoiceExtraction } from "./invoiceExtraction";
import { invoiceEntryAdvice } from "./invoiceEntryAdvice";

describe("Epoch AI invoice extraction validation", () => {
  const valid = {
    supplierName: "VOX AUDIO GUIDE",
    invoiceNumber: "9595/2026",
    invoiceDate: "2026-09-09",
    invoiceTotal: "202.00",
    currency: "EUR",
    serviceDescription: "Audio guide services",
    evidence: "Invoice total shown in PDF",
  };

  it("accepts valid invoice information", () => {
    expect(validateInvoiceExtraction(valid)).toEqual(valid);
  });

  it("accepts missing amounts without inventing values", () => {
    const result = validateInvoiceExtraction({
      ...valid,
      invoiceTotal: null,
    });

    expect(result.invoiceTotal).toBeNull();
  });

  it("rejects invalid monetary precision", () => {
    expect(() =>
      validateInvoiceExtraction({
        ...valid,
        invoiceTotal: "202.999",
      })
    ).toThrow();
  });

  it("rejects invalid currency codes", () => {
    expect(() =>
      validateInvoiceExtraction({
        ...valid,
        currency: "EURO",
      })
    ).toThrow();
  });

  it("rejects unexpected fields", () => {
    expect(() =>
      validateInvoiceExtraction({
        ...valid,
        approvedByAI: true,
      })
    ).toThrow();
  });

  it("routes evidenced office software to Additional Expenses and reviews non-EUR and credit documents manually", () => {
    const software = validateInvoiceExtraction({
      ...valid,
      supplierName: "Adobe Systems Software Ireland Ltd",
      serviceDescription: "Acrobat Pro subscription",
      purpose: "OFFICE_SOFTWARE",
    });
    expect(invoiceEntryAdvice(software)).toBe("ADDITIONAL_EXPENSE");
    expect(invoiceEntryAdvice({ ...software, currency: "USD" })).toBe("REVIEW_OVERHEAD");
    expect(invoiceEntryAdvice({ ...software, documentType: "CREDIT_NOTE" })).toBe("REVIEW_OVERHEAD");
    expect(invoiceEntryAdvice({ ...software, serviceDescription: null })).toBe("REVIEW");
    expect(invoiceEntryAdvice({ ...valid, purpose: "TOUR_SUPPLIER_SERVICE" })).toBe("SUPPLIER_PAYABLE");
  });
});
