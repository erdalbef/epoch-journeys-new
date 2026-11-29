import { afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { readFinanceFile } from "@/lib/storage/finansFileStorage";
import { loadSupplierInvoice } from "./loadSupplierInvoice";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({
  db: { supplierPayable: { findUnique: vi.fn() } },
}));
vi.mock("@/lib/storage/finansFileStorage", () => ({ readFinanceFile: vi.fn() }));

const pdf = Buffer.from("%PDF-1.7 test fixture");
const linkedInvoice = {
  id: "invoice-pdf",
  originalFileName: "invoice.pdf",
  storagePath: "https://fixture.private.blob.vercel-storage.com/accounting/invoice.pdf",
  mimeType: "application/pdf",
  fileSize: pdf.length,
};

afterEach(() => vi.resetAllMocks());

describe("loadSupplierInvoice", () => {
  it("loads the original PDF from its saved private Finance Documents record", async () => {
    vi.mocked(db.supplierPayable.findUnique).mockResolvedValueOnce({
      documents: [linkedInvoice],
    } as never);
    vi.mocked(readFinanceFile).mockResolvedValueOnce(pdf);

    expect(await loadSupplierInvoice("payable")).toEqual({
      status: "READY",
      document: {
        id: linkedInvoice.id,
        fileName: linkedInvoice.originalFileName,
        mimeType: linkedInvoice.mimeType,
        content: `data:application/pdf;base64,${pdf.toString("base64")}`,
      },
    });
    expect(readFinanceFile).toHaveBeenCalledWith(linkedInvoice.storagePath);
  });

  it("loads an image already saved as the payable's linked invoice", async () => {
    const png = Buffer.from("89504e470d0a1a0a", "hex");
    const linkedImage = {
      ...linkedInvoice,
      originalFileName: "invoice.png",
      mimeType: "image/png",
      fileSize: png.length,
    };
    vi.mocked(db.supplierPayable.findUnique).mockResolvedValueOnce({ documents: [linkedImage] } as never);
    vi.mocked(readFinanceFile).mockResolvedValueOnce(png);

    expect(await loadSupplierInvoice("payable")).toEqual({
      status: "READY",
      document: {
        id: linkedImage.id,
        fileName: linkedImage.originalFileName,
        mimeType: linkedImage.mimeType,
        content: `data:image/png;base64,${png.toString("base64")}`,
      },
    });
  });

  it("does not treat a payable as having a single invoice when a second invoice is in another format", async () => {
    vi.mocked(db.supplierPayable.findUnique).mockResolvedValueOnce({
      documents: [
        linkedInvoice,
        { ...linkedInvoice, id: "invoice-scan", mimeType: "image/jpeg" },
      ],
    } as never);

    expect(await loadSupplierInvoice("payable")).toEqual({ status: "MULTIPLE" });
    expect(readFinanceFile).not.toHaveBeenCalled();
  });
});
