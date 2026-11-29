import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { accountingPeriod, financeDocument, payment, expense, bankStatementLine, readFinanceFile } = vi.hoisted(() => ({
  accountingPeriod: { findUnique: vi.fn() },
  financeDocument: { findMany: vi.fn() },
  payment: { findMany: vi.fn() },
  expense: { findMany: vi.fn() },
  bankStatementLine: { findMany: vi.fn() },
  readFinanceFile: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: { accountingPeriod, financeDocument, payment, expense, bankStatementLine } }));
vi.mock("@/lib/storage/finansFileStorage", () => ({ readFinanceFile }));

import { buildAccountingPackage } from "./buildAccountingPackage";
import {
  accountingMonthDocumentFilter,
  matchedOutgoingStatementPayment,
  monthlyAdditionalExpenseFilter,
} from "./statementPaymentMonth";

const november = { gte: new Date("2026-11-01"), lt: new Date("2026-12-01") };
const novemberStatement = {
  status: "POSTED",
  direction: "OUT",
  statementLine: { is: { matchStatus: "MATCHED", direction: "OUT", transactionDate: november } },
};
const invoiceDate = new Date("2026-09-18");
const payable = {
  id: "payable-id",
  supplierNameSnapshot: "Sample Supplier",
  supplierInvoiceNumber: "INV-123",
  internalReference: "SP-123",
  invoiceDate,
  approvedAmount: 50,
  balance: 8,
  currency: "EUR",
};

beforeEach(() => {
  vi.resetAllMocks();
  accountingPeriod.findUnique.mockResolvedValue({ year: 2026, month: 11, bankStatements: [] });
  payment.findMany.mockResolvedValue([]);
  expense.findMany.mockResolvedValue([]);
  financeDocument.findMany.mockResolvedValue([]);
  bankStatementLine.findMany.mockResolvedValue([]);
});

describe("monthly purchase reporting", () => {
  it("includes both private originals in the ZIP without reconstructing the source files", async () => {
    const prefix = "https://fixture.private.blob.vercel-storage.com/accounting/2026/11/1234567890000-abcdeabc-1234-1234-1234-123456789abc-";
    const statement = {
      bankAccountId: "bank-1", bankAccount: { name: "Bank" }, currency: "EUR",
      statementDate: new Date("2026-11-30"),
    };
    accountingPeriod.findUnique.mockResolvedValue({
      bankStatements: [
        { ...statement, id: "pdf", fileName: prefix + "statement.pdf", lines: [] },
        { ...statement, id: "movements", fileName: prefix + "movements.xlsx", lines: [{}] },
      ],
    });
    readFinanceFile.mockResolvedValueOnce(Buffer.from("original pdf"))
      .mockResolvedValueOnce(Buffer.from("original workbook"));

    const result = await buildAccountingPackage({ year: 2026, month: 11, part: 1, strict: true });
    const zip = await JSZip.loadAsync(result.buffer);

    expect(await zip.file("01-Bank-Statements/Bank-EUR/statement.pdf")?.async("string")).toBe("original pdf");
    expect(await zip.file("01-Bank-Statements/Bank-EUR/movements.xlsx")?.async("string")).toBe("original workbook");
    expect(result.reconstructedStatements).toEqual([]);
  });

  it("selects purchases by a matched outgoing statement date while preserving the manual filing basis", () => {
    expect(matchedOutgoingStatementPayment(november)).toEqual(novemberStatement);
    const where = accountingMonthDocumentFilter(2026, 11);
    expect(where.OR?.[0]).toMatchObject({
      accountingPeriod: { is: { year: 2026, month: 11 } },
      OR: expect.arrayContaining([{ accountingCategory: null }]),
    });
    expect(where.OR?.[1]).toMatchObject({
      AND: [
        expect.objectContaining({ accountingCategory: "EXPENSES_PURCHASES" }),
        { OR: expect.arrayContaining([
          { supplierPayablePayment: { is: { bankTransactions: { some: novemberStatement } } } },
          { supplierPayablePaymentId: null, supplierPayable: { is: { payments: { some: { bankTransactions: { some: novemberStatement } } } } } },
          { expense: { is: { bankTransactions: { some: novemberStatement } } } },
        ]) },
      ],
    });
    expect(monthlyAdditionalExpenseFilter(2026, 11).OR).toEqual([
      { paymentSource: "COMPANY_BANK", paymentStatus: "PAID", bankTransactions: { some: novemberStatement } },
      { paymentSource: { not: "COMPANY_BANK" }, expenseDate: november },
    ]);
  });

  it("includes a September invoice in the November ZIP and reports only November's statement amount", async () => {
    financeDocument.findMany.mockResolvedValue([{
      id: "invoice-id",
      title: "Sample Invoice",
      accountingCategory: "EXPENSES_PURCHASES",
      originalFileName: "invoice.pdf",
      documentDate: invoiceDate,
      createdAt: invoiceDate,
      referenceNumber: "INV-123",
      storagePath: "https://fixture.example/invoice.pdf",
      supplierPayable: payable,
    }]);
    readFinanceFile.mockResolvedValue(Buffer.from("%PDF-test"));
    bankStatementLine.findMany.mockResolvedValue([{
      transactionDate: new Date("2026-11-02"),
      amount: 19.99,
      currency: "EUR",
      reference: "STATEMENT-1",
      matchedBankTransaction: { supplierPayablePayment: { payable } },
    }]);
    expense.findMany.mockResolvedValue([{
      category: "SOFTWARE",
      amount: 25,
      expenseDate: invoiceDate,
      paidAt: invoiceDate,
      currency: "EUR",
      paymentSource: "COMPANY_BANK",
      paymentStatus: "PAID",
      vendorName: "Software",
      bankTransactions: [{ statementLine: { transactionDate: new Date("2026-11-03"), amount: 25 } }],
    }]);

    const { buffer } = await buildAccountingPackage({ year: 2026, month: 11, part: 1, strict: true });
    const zip = await JSZip.loadAsync(buffer);
    expect(await zip.file("03-Expenses-Purchases/invoice.pdf")?.async("string")).toBe("%PDF-test");
    expect(await zip.file("SUMMARY/Supplier-Summary.csv")?.async("string"))
      .toContain("Sample Supplier,EUR,1,50.00,19.99,8.00,OUTSTANDING");
    expect(await zip.file("SUMMARY/Supplier-Statement-Payments.csv")?.async("string"))
      .toContain("2026-11-02,Sample Supplier,SP-123,INV-123,2026-09-18,STATEMENT-1,19.99,EUR");
    expect(await zip.file("SUMMARY/Additional-Expenses-Summary.csv")?.async("string"))
      .toContain("2026-09-18,2026-11-03,Matched statement,Software,Software");
    expect(bankStatementLine.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ transactionDate: november, matchStatus: "MATCHED" }),
    }));
  });
});
