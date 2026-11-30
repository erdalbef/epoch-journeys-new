import { beforeEach, describe, expect, it, vi } from "vitest";

import { reviewSavedDocuments } from "./reviewSavedDocuments";
import { comparePaymentEvidence } from "./savedDocumentMatching";

const mocks = vi.hoisted(() => ({
  documents: vi.fn(),
  statements: vi.fn(),
  movements: vi.fn(),
  ledger: vi.fn(),
  readDocument: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {
  financeDocument: { findMany: mocks.documents },
  bankStatement: { findMany: mocks.statements },
  bankStatementLine: { findMany: mocks.movements },
  bankTransaction: { findMany: mocks.ledger },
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
  mocks.ledger.mockResolvedValue([]);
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

  it("distinguishes installment proof from the purchase invoice and reports ledger entries without statements", async () => {
    const exactPaymentProof = {
      ...invoice, id: "proof-1", type: "SUPPLIER_PAYMENT_PROOF", supplierPayablePaymentId: "installment-1",
    };
    const otherPaymentProof = { ...exactPaymentProof, id: "proof-2", supplierPayablePaymentId: "installment-2" };
    const nonspecificProof = { ...exactPaymentProof, id: "proof-unspecified", supplierPayablePaymentId: null };
    mocks.documents.mockResolvedValueOnce([]).mockResolvedValueOnce([nonspecificProof, otherPaymentProof, exactPaymentProof]);
    mocks.statements.mockResolvedValue([{
      id: "statement-1", bankAccountId: "bank-1", _count: { lines: 1 },
    }, {
      id: "pdf-2", bankAccountId: "bank-2", bankAccount: { name: "Second account" },
      currency: "USD", fileName: "september.pdf", _count: { lines: 0 },
    }]);
    const paidLine = {
      ...bankLine, matchStatus: "MATCHED", bankStatement: { bankAccountId: "bank-1" },
      matchedBankTransaction: {
        id: "ledger-1", bankAccountId: "bank-1", amount: 19.99, currency: "EUR", direction: "OUT",
        status: "POSTED", type: "SUPPLIER_PAYMENT", supplierPayablePaymentId: "installment-1",
        supplierPayablePayment: { payableId: invoice.supplierPayableId },
      },
    };
    mocks.movements.mockResolvedValue([paidLine]);
    mocks.ledger.mockResolvedValue([{
      id: "ledger-2", bankAccountId: "bank-2", bankAccount: { name: "Second account" },
      transactionDate: new Date("2026-09-19"), amount: 19.99, currency: "USD", direction: "OUT",
      statementLine: null,
    }]);

    const review = await reviewSavedDocuments(2026, 9, "admin-1", true);

    expect(review.rows[0]).toMatchObject({
      status: "linked", evidenceGap: "No linked purchase invoice or receipt found.",
      documents: [{ id: "proof-1" }],
    });
    expect(review.coverage?.gaps).toEqual([expect.objectContaining({
      id: "ledger-2", finding: "No imported movements for this account in this period",
    })]);
    expect(review.statementsWithoutMovements).toEqual([{ id: "pdf-2", account: "Second account", currency: "USD" }]);
  });

  it("finds a reference in a saved original when there is no matching metadata", async () => {
    const standalone = { ...invoice, supplierPayable: null, referenceNumber: null };
    mocks.documents.mockResolvedValueOnce([standalone]).mockResolvedValueOnce([]);
    mocks.statements.mockResolvedValue([{ id: "statement-1", bankAccountId: "bank-1", _count: { lines: 1 } }]);
    mocks.movements.mockResolvedValue([{
      ...bankLine, description: "Payment reference INT708322", bankStatement: { bankAccountId: "bank-1" },
    }]);
    mocks.readDocument.mockImplementation(async (_file, _references, onTextRead) => {
      onTextRead(" invoice int708322 total 19 99 ");
      return "text-read";
    });

    const review = await reviewSavedDocuments(2026, 9, "admin-1", true);

    expect(review.rows[0]).toMatchObject({
      status: "possible", documents: [{ id: standalone.id, reasons: ["A statement reference appears in the saved original"] }],
    });
    expect(review.awaitingPayment).toEqual([]);
  });

  it("does not use an amount alone or suggest cross-currency evidence", () => {
    const evidence = {
      amounts: [19.99], names: ["Adobe"], references: ["3584112304"], direction: "OUT" as const, currency: "EUR",
    };
    expect(comparePaymentEvidence({ ...bankLine, direction: "OUT", description: "Unrelated purchase" }, evidence)).toEqual([]);
    expect(comparePaymentEvidence({ ...bankLine, direction: "OUT", currency: "USD" }, evidence)).toEqual([]);
  });
});
