import { expect, it, vi } from "vitest";

import { findDocumentBankCandidates } from "./findDocumentBankCandidates";

const mocks = vi.hoisted(() => ({ movements: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { bankStatementLine: { findMany: mocks.movements } } }));

it("suggests a June payment for a matching October invoice and excludes an unrelated equal debit", async () => {
  const matchingMovement = {
    id: "line-1", bankStatementId: "statement-1", bankStatement: { bankAccount: { name: "Test EUR account" } },
    transactionDate: new Date("2026-06-08T00:00:00Z"), direction: "OUT", currency: "EUR",
    reference: "bank-ref", description: "GUNEY ORNEK GUIDING",
  };
  mocks.movements.mockResolvedValue([
    matchingMovement,
    { ...matchingMovement, id: "line-2", reference: "other-ref", description: "A DIFFERENT SUPPLIER" },
  ]);
  const result = await findDocumentBankCandidates({
    amount: "2500.00", currency: "EUR", documentDate: "2026-10-27",
    counterparty: "Güney Örnek", reference: null, uploadType: "SUPPLIER_INVOICE",
  });

  expect(result.candidates).toEqual([expect.objectContaining({
    id: "line-1", date: "2026-06-08", amount: 2500, reference: "bank-ref",
    reasons: ["Same amount and currency", "Supplier or customer name appears on the movement"],
  })]);
  expect(mocks.movements).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({
      amount: 2500, currency: "EUR", direction: "OUT", bankStatement: { status: { not: "ARCHIVED" } },
    }),
  }));
});
