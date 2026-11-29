import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { get } from "@vercel/blob";

import { readReviewDocument } from "./readReviewDocument";

vi.mock("server-only", () => ({}));
vi.mock("@vercel/blob", () => ({ get: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const document = {
  storagePath: "https://fixture.private.blob.vercel-storage.com/accounting/invoice.pdf",
  originalFileName: "invoice.pdf",
  fileSize: 1_000,
};

describe("reading a finance original", () => {
  it("checks an invoice reference in the private original without returning file text", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage().drawText("Invoice 3584112304");
    const bytes = await pdf.save();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.mocked(get).mockResolvedValueOnce({ stream: new Response(new Uint8Array(bytes)).body } as never);

    await expect(readReviewDocument(document, ["3584112304"])).resolves.toBe("reference-found");
    expect(get).toHaveBeenCalledWith(document.storagePath, expect.objectContaining({ access: "private" }));
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not retrieve an unapproved URL or a file declared over the size limit", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(readReviewDocument({ ...document, storagePath: "https://elsewhere.invalid/invoice.pdf" }, []))
      .resolves.toBe("unavailable");
    await expect(readReviewDocument({ ...document, fileSize: 5 * 1024 * 1024 }, [])).resolves.toBe("not-checked");
    expect(fetch).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });
});
