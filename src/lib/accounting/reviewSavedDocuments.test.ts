import { beforeEach, describe, expect, it, vi } from "vitest";

import { reviewSavedDocuments } from "./reviewSavedDocuments";
import { comparePaymentEvidence } from "./savedDocumentMatching";

const mocks = vi.hoisted(() => ({
  documents: vi.fn(),
  statements: vi.fn(),
  movements: vi.fn(),
  readDocument: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {
  financeDocument: { findMany: mocks.documents },
  bankStatement: { findMany: mocks.statements },
  bankStatementLine: { findMany: mocks.movements },
} }));
vi.mock("./readReviewDocument", () => ({ readReviewDocument: mocks.readDocument }));

const invoice = {
  id: "invoice-1",
  title: "Adobe invoice",
  type: "SUPPLIER_INVOICE",
  referenceNumber: "3584112304",
  accountingPeriod: { year: 2026, month: 8 },
  originalFileName: "adobe.pdf",
  storagePath: "private locator",
  fileSize: 5_000,
  supplierPayableId: "payable-1",
  supplierPayable: {
    currency: "EUR",
    approvedAmount: 19.99,
    approvalStatus: "APPROVED",
    invoiceDate: new Date("2026-08-28"),
    supplierInvoiceNumber: "3584112304",
    supplierNameSnapshot: "Adobe Systems Software Ireland Ltd",
    payments: [],
  },
};
const bankLine = {
  id: "payment-1", bankStatementId: "statement-1", amount: 19.99, currency: "EUR",
  direction: "OUT", matchStatus: "UNMATCHED", transactionDate: new Date("2026-09-19"),
  reference: null, description: "Card payment ADOBE", matchedBankTransaction: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  mocks.statements.mockResolvedValue([{ id: "statement-1" }]);
  mocks.readDocument.mockResolvedValue("reference-found");
});

describe("saved financial document review", () => {
  it("proposes an earlier-month invoice against the September payment without changing its invoice date", async () => {
    mocks.documents.mockResolvedValueOnce([]).mockResolvedValueOnce([invoice]);
    mocks.movements.mockResolvedValue([bankLine]);

    const review = await reviewSavedDocuments(2026, 9, "admin-1");
    expect(review.rows[0]).toMatchObject({
      status: "possible", date: "2026-09-19",
      documents: [{
        id: invoice.id, invoiceDate: "2026-08-28", filingPeriod: { year: 2026, month: 8 },
        original: "reference-found", reasons: ["Same amount and currency", "Supplier or customer name appears on the movement"],
      }],
    });
    expect(mocks.readDocument).toHaveBeenCalledWith(invoice, expect.arrayContaining(["3584112304"]));
    expect(console.info).toHaveBeenCalledWith("EPOCH_ACCOUNTING_DOCUMENT_REVIEW",
      expect.stringContaining('"originalReadIds":["invoice-1"]'));
  });

  it("reports an existing link only when the saved statement and ledger transaction agree", async () => {
    mocks.documents.mockResolvedValueOnce([]).mockResolvedValueOnce([invoice]);
    mocks.movements.mockResolvedValue([{
      ...bankLine,
      matchStatus: "MATCHED",
      matchedBankTransaction: {
        id: "ledger-1", amount: 19.99, currency: "EUR", direction: "OUT",
        status: "POSTED", type: "SUPPLIER_PAYMENT", supplierPayablePayment: { payableId: invoice.supplierPayableId },
      },
    }]);
    expect((await reviewSavedDocuments(2026, 9, "admin-1")).rows[0].status).toBe("linked");
  });

  it("does not use an amount alone or suggest cross-currency evidence", () => {
    const evidence = {
      amounts: [19.99], names: ["Adobe"], references: ["3584112304"], direction: "OUT" as const, currency: "EUR",
    };
    expect(comparePaymentEvidence({ ...bankLine, direction: "OUT", description: "Unrelated purchase" }, evidence)).toEqual([]);
    expect(comparePaymentEvidence({ ...bankLine, direction: "OUT", currency: "USD" }, evidence)).toEqual([]);
  });
});
