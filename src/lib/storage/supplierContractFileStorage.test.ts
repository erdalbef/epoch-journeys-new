import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get, put } from "@vercel/blob";
import { MAX_CONTRACT_DOWNLOAD_BYTES, readSupplierContractFile, saveSupplierContractFile } from "./supplierContractFileStorage";

vi.mock("server-only", () => ({}));
vi.mock("@vercel/blob", () => ({ get: vi.fn(), put: vi.fn() }));

const supplierId = "fictional-supplier";
const pathname = "supplier-contracts/fictional-supplier/contract.pdf";
const base = "https://example.private.blob.vercel-storage.com/";
const url = base + pathname;
const input = () => ({ file: new File(["%PDF-1.4\nFictional"], "Original.pdf", { type: "application/pdf" }), supplierId, safeFileName: "Original.pdf" });
function retrieved(content = "fictional", overrides: Record<string, unknown> = {}) {
  return { statusCode: 200, stream: new Response(content).body,
    blob: { url, pathname, size: Buffer.byteLength(content), ...overrides } } as never;
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "offline-placeholder");
  vi.stubEnv("VERCEL_OIDC_TOKEN", "");
  vi.mocked(put).mockImplementation(async name => ({ pathname: name, url: base + name }) as never);
  vi.mocked(get).mockResolvedValue(retrieved());
});
afterEach(() => vi.unstubAllEnvs());

describe("Private supplier contract storage", () => {
  it("never enables public/local storage when authentication is missing", async () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    await expect(saveSupplierContractFile(input())).rejects.toThrow("not configured");
    expect(put).not.toHaveBeenCalled();
  });
  it("stores fresh immutable-by-application paths with explicit private no-overwrite options", async () => {
    const first = await saveSupplierContractFile(input());
    const second = await saveSupplierContractFile(input());
    expect(first.storagePath).not.toBe(second.storagePath);
    expect(first.originalFileName).toBe("Original.pdf");
    expect(first.localAbsolutePath).toBeNull();
    expect(put).toHaveBeenCalledWith(expect.stringMatching(/^supplier-contracts\/fictional-supplier\//), expect.any(File),
      expect.objectContaining({ access: "private", allowOverwrite: false, addRandomSuffix: false }));
  });
  it.each(["bad/other", "../bad", "bad\n", ""])("rejects invalid supplier storage id %j", async id => {
    await expect(saveSupplierContractFile({ ...input(), supplierId: id })).rejects.toThrow();
    expect(put).not.toHaveBeenCalled();
  });
  it.each(["../bad.pdf", "a/b.pdf", "bad\n", ".."])("rejects invalid safe filename %j", async safeFileName => {
    await expect(saveSupplierContractFile({ ...input(), safeFileName })).rejects.toThrow();
    expect(put).not.toHaveBeenCalled();
  });
  it("rejects a provider response that points elsewhere", async () => {
    vi.mocked(put).mockImplementation(async name => ({ pathname: name, url: base.replace(".private.", ".public.") + name }) as never);
    await expect(saveSupplierContractFile(input())).rejects.toThrow();
  });
  it("uses fresh authenticated reads and verifies the complete stream", async () => {
    expect((await readSupplierContractFile(url, supplierId)).toString()).toBe("fictional");
    expect(get).toHaveBeenCalledWith(url, expect.objectContaining({ access: "private", useCache: false }));
  });
  it.each([
    "/uploads/supplier-contracts/fictional-supplier/contract.pdf",
    url.replace(".private.", ".public."),
    url.replace("fictional-supplier", "different-supplier"),
    url.replace("contract.pdf", "%2e%2e/contract.pdf"),
    url + "?token=fictional",
    url + "#fragment",
    "http://example.private.blob.vercel-storage.com/" + pathname,
    "https://example.private.blob.vercel-storage.com.attacker.invalid/" + pathname,
    "https://other.example.private.blob.vercel-storage.com/" + pathname,
    url + "\n",
  ])("rejects untrusted path without SDK access: %s", async location => {
    await expect(readSupplierContractFile(location, supplierId)).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
  });
  it.each([{ url: base + "other.pdf" }, { pathname: "other.pdf" }, { size: null },
    { size: MAX_CONTRACT_DOWNLOAD_BYTES + 1 }, { size: 1 },
  ])("rejects mismatched SDK metadata %j", async overrides => {
    vi.mocked(get).mockResolvedValue(retrieved("fictional", overrides));
    await expect(readSupplierContractFile(url, supplierId)).rejects.toThrow();
  });
});
