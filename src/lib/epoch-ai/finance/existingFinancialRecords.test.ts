import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {} }));

import { findExistingFinancialRecords } from "./existingFinancialRecords";

const hash = "a".repeat(64);

const input = {
  invoiceNumber: "TEST-2026-001",
  supplierName: "Example Test Hotel Ltd.",
  sha256: hash
};

function mockRepository() {
  const payables = vi.fn().mockResolvedValue([]);
  const expenses = vi.fn().mockResolvedValue([]);
  const documents = vi.fn().mockResolvedValue([]);
  const sales = vi.fn().mockResolvedValue([]);

  const repository = {
    supplierPayable: { findMany: payables },
    expense: { findMany: expenses },
    financeDocument: { findMany: documents },
    salesDocument: { findMany: sales }
  } as unknown as NonNullable<
    Parameters<typeof findExistingFinancialRecords>[1]
  >;

  return { repository, payables, expenses, documents, sales };
}

const payable = {
  id: "test-payable",
  title: "Fictional invoice",
  supplierInvoiceNumber: input.invoiceNumber,
  supplierNameSnapshot: "Example Test Hotel Ltd.",
  supplier: {
    name: "Example Test Hotel",
    legalName: "Example Test Hotel Ltd."
  },
  invoiceDate: new Date("2026-12-01T00:00:00Z"),
  documentType: "FINAL_INVOICE",
  approvedAmount: "1100.00",
  currency: "EUR",
  approvalStatus: "DRAFT",
  paymentStatus: "UNPAID",
  cancelledAt: null
};

describe("Existing financial record matching", () => {
  it("searches all four record sources with bounded exact references", async () => {
    const mock = mockRepository();

    await findExistingFinancialRecords(input, mock.repository);

    const reference = {
      equals: input.invoiceNumber,
      mode: "insensitive"
    };

    expect(mock.payables).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { supplierInvoiceNumber: reference },
        take: 11
      })
    );

    expect(mock.expenses).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          direction: "EXPENSE",
          supplierInvoiceNumber: reference
        },
        take: 11
      })
    );

    expect(mock.sales).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { documentNumber: reference },
        take: 11
      })
    );

    expect(mock.documents).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 11,
        where: {
          OR: expect.arrayContaining([
            { referenceNumber: reference },
            { storedFileName: { contains: "sha256-" + hash } }
          ])
        }
      })
    );
  });

  it("returns payable candidates without verifying entity ownership", async () => {
    const mock = mockRepository();
    mock.payables.mockResolvedValue([payable]);

    const result = await findExistingFinancialRecords(
      input, mock.repository
    );

    expect(result.payables[0]).toMatchObject({
      id: "test-payable",
      supplierNameMatches: true,
      approvedAmount: "1100.00",
      recordedPaymentStatus: "UNPAID"
    });

    expect(result.entityScopeVerified).toBe(false);
    expect(result.automaticAction).toBe(false);
  });

  it("does not hide candidates with a different supplier name", async () => {
    const mock = mockRepository();
    mock.payables.mockResolvedValue([payable]);

    const result = await findExistingFinancialRecords({
      ...input,
      supplierName: "Another Hotel"
    }, mock.repository);

    expect(result.payables[0].supplierNameMatches).toBe(false);
  });

  it("preserves links between documents and financial obligations", async () => {
    const mock = mockRepository();

    mock.documents.mockResolvedValue([{
      id: "test-document",
      title: "Fictional evidence",
      type: "SUPPLIER_INVOICE",
      originalFileName: "D999.pdf",
      storedFileName: "sha256-" + hash + ".pdf",
      referenceNumber: input.invoiceNumber,
      documentDate: null,
      supplier: null,
      expenseId: "test-expense",
      supplierPayableId: "test-payable",
      supplierPayablePaymentId: null,
      salesDocumentId: null,
      accountingCategory: null
    }]);

    const result = await findExistingFinancialRecords(
      input, mock.repository
    );

    expect(result.documents[0]).toMatchObject({
      storedFingerprintTagMatches: true,
      expenseId: "test-expense",
      supplierPayableId: "test-payable"
    });

    expect(result.documents[0]).not.toHaveProperty("storedFileName");
  });

  it("keeps sales documents separate from purchase obligations", async () => {
    const mock = mockRepository();

    mock.sales.mockResolvedValue([{
      id: "test-sale",
      documentNumber: input.invoiceNumber,
      issueDate: null,
      type: "INVOICE",
      status: "DRAFT",
      totalAmount: "1100.00",
      currency: "EUR"
    }]);

    const result = await findExistingFinancialRecords(
      input, mock.repository
    );

    expect(result.sales[0].direction).toBe("INCOME");
    expect(result.payables).toEqual([]);
    expect(result.expenses).toEqual([]);
  });

  it("rejects missing or punctuation-only references before querying", async () => {
    const mock = mockRepository();

    await expect(findExistingFinancialRecords({
      ...input,
      invoiceNumber: "---"
    }, mock.repository)).rejects.toThrow("valid invoice reference");

    expect(mock.payables).not.toHaveBeenCalled();
    expect(mock.documents).not.toHaveBeenCalled();
  });

  it("rejects invalid fingerprints before querying", async () => {
    const mock = mockRepository();

    await expect(findExistingFinancialRecords({
      ...input,
      sha256: "invalid"
    }, mock.repository)).rejects.toThrow("Invalid document fingerprint");

    expect(mock.documents).not.toHaveBeenCalled();
  });

  it("reports truncated candidate lists", async () => {
    const mock = mockRepository();

    mock.payables.mockResolvedValue(
      Array.from({ length: 11 }, (_, i) => ({
        ...payable,
        id: "test-" + i
      }))
    );

    const result = await findExistingFinancialRecords(
      input, mock.repository
    );

    expect(result.payables).toHaveLength(10);
    expect(result.truncated.payables).toBe(true);
  });

  it("does not treat a database failure as a successful empty search", async () => {
    const mock = mockRepository();

    mock.expenses.mockRejectedValue(new Error("Database unavailable"));

    await expect(findExistingFinancialRecords(
      input, mock.repository
    )).rejects.toThrow("Database unavailable");
  });
});