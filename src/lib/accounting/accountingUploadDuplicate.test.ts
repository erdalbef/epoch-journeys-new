import { describe, expect, it, vi } from "vitest";
import { findRecordedAccountingUpload, hashFinanceOriginal, invoiceReference, referenceKey } from "./accountingUploadDuplicate";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {} }));

describe("Accounting invoice identity", () => {
  it("normalizes an invoice label while retaining the printed reference", () => {
    expect(invoiceReference("Invoice No. 429830")).toBe("429830");
    expect(invoiceReference("INVOICE-2026-999")).toBe("INVOICE-2026-999");
    expect(invoiceReference("INVOICEABC42")).toBe("INVOICEABC42");
    expect(referenceKey("Reference: INV-45-A")).toBe("inv45a");
  });

  it("checks the supplier and date before treating a matching reference as a duplicate", async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const findMany = vi.fn().mockResolvedValue([
      { id: "earlier", title: "Earlier invoice", referenceNumber: "429830", documentDate: new Date("2025-09-07") },
      { id: "current", title: "Current invoice", referenceNumber: "Invoice No. 429830", documentDate: new Date("2026-09-07") },
    ]);
    const result = await findRecordedAccountingUpload({
      hash: hashFinanceOriginal(Buffer.from("fixture")), supplierId: "supplier-1",
      referenceNumber: "429830", type: "SUPPLIER_INVOICE", documentDate: new Date("2026-09-07"),
    }, { financeDocument: { findFirst, findMany } } as unknown as Parameters<typeof findRecordedAccountingUpload>[1]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      AND: [{ OR: [{ supplierId: "supplier-1" }, { expense: { supplierId: "supplier-1" } }, { supplierPayable: { supplierId: "supplier-1" } }] }],
    }) }));
    expect(result?.href).toBe("/api/admin/finance/documents/current/download");
  });
});
