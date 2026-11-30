import { describe, expect, it, vi } from "vitest";

import { validateFinanceAssessment } from "./assessFinanceDocument";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {} }));

const invoice = {
  module: "expense", category: "EXPENSES_PURCHASES", documentKind: "Software invoice",
  uploadType: "EXPENSE_INVOICE", uploadSubcategory: "Other Supplier Invoice / Receipt",
  tourReference: null, bookingReference: null,
  counterparty: "Adobe", reference: "INV-12345", documentDate: "2026-09-18", amount: "19.99",
  currency: "EUR", evidence: "Software subscription on page 1.", missing: [],
};

describe("Finance document routing", () => {
  it("accepts real routing keys and keeps printed financial fields", () => {
    expect(validateFinanceAssessment(invoice)).toEqual(invoice);
  });

  it("requires manual review of incompatible categories and unverified amounts or dates", () => {
    expect(validateFinanceAssessment({
      ...invoice, category: "CASH", documentDate: "2026-02-30", amount: "1,999.00", currency: "€",
    })).toMatchObject({ module: "expense", category: null, documentDate: null, amount: null, currency: null });
    expect(validateFinanceAssessment({ ...invoice, module: null }).category).toBeNull();
  });

  it("rejects a model-supplied destination outside the Admin catalog", () => {
    expect(() => validateFinanceAssessment({ ...invoice, module: "/unknown" })).toThrow();
  });
});
