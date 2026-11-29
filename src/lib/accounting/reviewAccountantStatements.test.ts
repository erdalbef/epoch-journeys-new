import { beforeEach, describe, expect, it, vi } from "vitest";

const { statements, countDocuments, countExpenses } = vi.hoisted(() => ({
  statements: vi.fn(), countDocuments: vi.fn(), countExpenses: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({
  db: {
    bankStatement: { findMany: statements },
    financeDocument: { count: countDocuments },
    expense: { count: countExpenses },
  },
}));

import { reviewAccountantStatements } from "./reviewAccountantStatements";

const line = {
  id: "line-1", amount: "19.99", currency: "EUR", direction: "OUT",
  transactionDate: new Date("2026-11-04"), reference: null,
  matchStatus: "MATCHED", matchedBankTransactionId: "transaction-1",
};

beforeEach(() => {
  vi.resetAllMocks();
  countDocuments.mockResolvedValue(0);
  countExpenses.mockResolvedValue(0);
});

describe("pre-send statement review", () => {
  it("checks imported amounts, unmatched entries and invoice links through the payable", async () => {
    const ledger = {
      ...line,
      id: "transaction-1",
      status: "POSTED",
      type: "SUPPLIER_PAYMENT",
      documents: [],
      expense: null,
      supplierPayablePayment: { payable: { documents: [{ id: "supplier-invoice" }] } },
    };
    statements.mockResolvedValue([{ bankAccountId: "bank-1", fileName: "movements.xlsx", lines: [
      { ...line, matchedBankTransaction: ledger },
      { ...line, id: "line-2", amount: "20.99", matchedBankTransaction: ledger },
      { ...line, id: "line-3", matchStatus: "UNMATCHED", matchedBankTransactionId: null, matchedBankTransaction: null },
      { ...line, id: "line-4", matchedBankTransaction: { ...ledger, supplierPayablePayment: { payable: { documents: [] } } } },
    ] }, { bankAccountId: "bank-1", fileName: "statement.pdf", lines: [] }]);
    countDocuments.mockResolvedValueOnce(2).mockResolvedValueOnce(0);

    expect(await reviewAccountantStatements(2026, 11)).toEqual({
      statementCount: 2,
      statementLineCount: 4,
      warnings: [
        "1 statement movement(s) await a ledger match.",
        "1 recorded statement match(es) disagree with the ledger.",
        "1 matched purchase payment(s) have no linked invoice or receipt in this package.",
        "2 document(s) need an Accounting category.",
      ],
    });
  });
});
