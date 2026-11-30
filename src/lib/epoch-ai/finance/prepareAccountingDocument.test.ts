import { beforeEach, describe, expect, it, vi } from "vitest";
import { findAccountingSupplier, prepareAccountingDocument } from "./prepareAccountingDocument";

const mocks = vi.hoisted(() => ({
  findPayables: vi.fn(),
  findDocument: vi.fn(),
  options: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {
  supplierPayable: { findMany: mocks.findPayables },
  financeDocument: { findFirst: mocks.findDocument, findMany: () => [] },
} }));
vi.mock("@/lib/accounting/accountingUploadOptions", () => ({ loadAccountingUploadOptions: mocks.options }));

const supplier = { id: "supplier-1", name: "NOVOTEL AACHEN" };
const assessment = {
  module: "payable", category: "EXPENSES_PURCHASES", documentKind: "Supplier invoice",
  uploadType: "SUPPLIER_INVOICE", uploadSubcategory: "Hotels / Accommodation",
  counterparty: "Novotel Aachen City", tourReference: null, bookingReference: null,
  documentDate: "2026-09-07", reference: "Invoice No. 429830", amount: "3944.00", currency: "EUR",
  evidence: "Group accommodation.", missing: [], fileName: "AACHEN FINAL INVOICE.pdf", existing: [],
} as const;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.findDocument.mockResolvedValue(null);
  mocks.options.mockResolvedValue({
    suppliers: [supplier], tours: [{ id: "tour-1", title: "Central Europe", tourCode: "CEEU1" }],
    bookings: [], departures: [], bankAccounts: [{ id: "bank-1", name: "Epoch", currency: "EUR" }],
  });
});

describe("filled Accounting draft", () => {
  it("uses the matched payment month, leaving the original invoice date unchanged", async () => {
    mocks.findPayables.mockResolvedValue([{
      id: "payable-1", supplierInvoiceNumber: "429830", invoiceDate: new Date("2026-09-07"), tourId: "tour-1",
      payments: [{ bankTransactions: [{
        status: "POSTED", type: "SUPPLIER_PAYMENT", currency: "EUR", direction: "OUT", bankAccountId: "bank-1",
        statementLine: { matchStatus: "MATCHED", currency: "EUR", direction: "OUT",
          transactionDate: new Date("2026-10-03"), amount: { equals: () => true },
          bankStatement: { bankAccountId: "bank-1", status: "IMPORTED" },
        },
      }] }],
    }]);
    const review = await prepareAccountingDocument({ ...assessment, missing: [], existing: [] },
      assessment.fileName, "hash", null);
    expect(review.draft).toMatchObject({
      month: 10, year: 2026, documentDate: "2026-09-07", referenceNumber: "429830",
      supplierId: "supplier-1", type: "SUPPLIER_INVOICE", subcategory: "Hotels / Accommodation",
      tourId: "tour-1", bankAccountId: "bank-1",
    });
    expect(review.duplicate).toBeNull();
  });

  it("leaves an ambiguous supplier name for review", () => {
    expect(findAccountingSupplier("Novotel Aachen", [
      { ...supplier, name: "Novotel Aachen City" }, { id: "supplier-2", name: "Novotel Aachen Centre" },
    ])).toBeNull();
  });
});
