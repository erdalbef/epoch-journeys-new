import { beforeEach, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth";
import { db } from "@/lib/db";
import { saveSupplierContractFile } from "@/lib/storage/supplierContractFileStorage";
import { POST as createContract } from "./route";
import { POST as uploadContract } from "./upload/route";

const m = vi.hoisted(() => ({ actor: vi.fn(), supplier: vi.fn(), previous: vi.fn(), create: vi.fn(), update: vi.fn(), transaction: vi.fn(), save: vi.fn(), deletion: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ db: {
  user: { findUnique: m.actor }, supplier: { findUnique: m.supplier },
  supplierContract: { findFirst: m.previous }, $transaction: m.transaction,
} }));
vi.mock("@/lib/storage/supplierContractFileStorage", () => ({
  saveSupplierContractFile: m.save, deleteSupplierContractFile: m.deletion,
}));

const supplierId = "fictional-supplier";
const origin = "https://www.epochjourneys.com";
const context = { params: Promise.resolve({ id: supplierId }) };
const stored = {
  originalFileName: "contract.pdf", storedFileName: "private-contract.pdf",
  storagePath: "https://example.private.blob.vercel-storage.com/supplier-contracts/fictional-supplier/private-contract.pdf",
  mimeType: "application/pdf", fileSize: 15, localAbsolutePath: null,
};
function metadata(body: unknown = { title: "Fictional contract" }, requestOrigin: string | null = origin, headers: HeadersInit = {}) {
  const h = new Headers(headers);
  h.set("Content-Type", "application/json");
  if (requestOrigin) h.set("Origin", requestOrigin);
  return createContract(new Request(origin, { method: "POST", headers: h, body: JSON.stringify(body) }), context);
}
function upload(requestOrigin: string | null = origin, headers: HeadersInit = {}) {
  const form = new FormData();
  form.set("title", "Fictional contract");
  form.set("file", new File(["%PDF-1.4\nMock"], "contract.pdf", { type: "application/pdf" }));
  const h = new Headers(headers); if (requestOrigin) h.set("Origin", requestOrigin);
  return uploadContract(new Request(origin, { method: "POST", headers: h, body: form }), context);
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: "fictional-admin", role: "ADMIN" } } as never);
  m.actor.mockResolvedValue({ role: "ADMIN", status: "ACTIVE" });
  m.supplier.mockResolvedValue({ id: supplierId, defaultCurrency: "EUR" });
  m.save.mockResolvedValue(stored);
  m.create.mockImplementation(async ({ data }) => ({ ...data, id: "fictional-contract", depositPercent: null, depositAmount: null }));
  m.transaction.mockImplementation(async callback => callback({ supplierContract: { create: m.create, update: m.update } }));
});

describe("Supplier contract mutation boundaries", () => {
  it("checks ACTIVE administrator status for both routes before supplier lookup", async () => {
    m.actor.mockResolvedValue({ role: "ADMIN", status: "INACTIVE" });
    expect((await metadata()).status).toBe(403);
    expect((await upload()).status).toBe(403);
    expect(db.supplier.findUnique).not.toHaveBeenCalled();
    expect(saveSupplierContractFile).not.toHaveBeenCalled();
  });
  it.each([null, "https://untrusted.invalid"])("rejects untrusted origin %j on both routes", async requestOrigin => {
    expect((await metadata(undefined, requestOrigin)).status).toBe(403);
    expect((await upload(requestOrigin)).status).toBe(403);
    expect(m.supplier).not.toHaveBeenCalled();
    expect(m.transaction).not.toHaveBeenCalled();
  });
  it("rejects cross-site requests despite a matching origin", async () => {
    expect((await metadata(undefined, origin, { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await upload(origin, { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect(m.supplier).not.toHaveBeenCalled();
  });
  it("bounds requests before supplier lookups or storage writes", async () => {
    expect((await metadata(undefined, origin, { "Content-Length": "65537" })).status).toBe(413);
    expect((await upload(origin, { "Content-Length": String(22 * 1024 * 1024) })).status).toBe(413);
    expect(m.supplier).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
  });
  it.each(["documentUrl", "originalFileName", "storedFileName", "mimeType", "fileSize"])("rejects injected file field %s in metadata-only creation", async field => {
    expect((await metadata({ title: "Fictional contract", [field]: field === "fileSize" ? 15 : stored.storagePath })).status).toBe(400);
    expect(m.transaction).not.toHaveBeenCalled();
    expect(m.save).not.toHaveBeenCalled();
  });
  it("preserves metadata-only contract creation without attachments", async () => {
    expect((await metadata()).status).toBe(201);
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ supplierId, documentUrl: null, originalFileName: null, storedFileName: null, mimeType: null, fileSize: null }),
    }));
  });
  it("registers only server-returned upload metadata on successful upload", async () => {
    expect((await upload()).status).toBe(201);
    expect(m.save).toHaveBeenCalledWith(expect.objectContaining({ supplierId, file: expect.any(File), safeFileName: "contract.pdf" }));
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ supplierId, documentUrl: stored.storagePath, originalFileName: stored.originalFileName, storedFileName: stored.storedFileName }),
    }));
    expect(m.deletion).not.toHaveBeenCalled();
  });
  it("retains evidence if database outcome cannot be confirmed", async () => {
    m.transaction.mockRejectedValue(new Error("Fictional confidential DB details"));
    const response = await upload();
    expect(response.status).toBe(500);
    const result = await response.text();
    expect(result).toContain("Check the supplier");
    expect(result).not.toContain("confidential DB details");
    expect(m.save).toHaveBeenCalledOnce();
    expect(m.deletion).not.toHaveBeenCalled();
  });
});
