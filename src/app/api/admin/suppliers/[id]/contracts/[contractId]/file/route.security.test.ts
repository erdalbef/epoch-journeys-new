import { beforeEach, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth";
import { get } from "@vercel/blob";
import { db } from "@/lib/db";

import { GET } from "./route";
import { MAX_CONTRACT_DOWNLOAD_BYTES } from "@/lib/storage/supplierContractFileStorage";

vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));

vi.mock("@vercel/blob", () => ({
  get: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: vi.fn() },
    supplierContract: { findFirst: vi.fn() },
  },
}));

const fixture = {
  id: "fictional-contract",
  documentUrl: "https://example.private.blob.vercel-storage.com/supplier-contracts/fictional-supplier/contract.pdf",
  originalFileName: "contract.pdf",
  mimeType: "application/pdf",
  fileSize: 25,
};

function privateResult(content: string | Uint8Array, size: number) {
  return {
    statusCode: 200,
    stream: new Response(content as BodyInit).body,
    blob: { url: fixture.documentUrl, pathname: "supplier-contracts/fictional-supplier/contract.pdf", size },
  } as never;
}

function download() {
  return GET(
    new Request("https://www.epochjourneys.com"),
    {
      params: Promise.resolve({
        id: "fictional-supplier",
        contractId: fixture.id,
      }),
    },
  );
}

async function denied(status: number) {
  const result = await download();

  expect(result.status).toBe(status);
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(db.supplierContract.findFirst).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();

  vi.mocked(getServerSession).mockResolvedValue({
    user: { id: "fictional-admin", role: "ADMIN" },
  } as never);

  vi.mocked(db.user.findUnique).mockResolvedValue({
    role: "ADMIN",
    status: "ACTIVE",
  } as never);

  vi.mocked(db.supplierContract.findFirst)
    .mockResolvedValue(fixture as never);

  vi.mocked(get).mockResolvedValue(privateResult("%PDF-1.4\nFictional contract", 27));
});

describe("Secure supplier contract downloads", () => {
  it("rejects unauthenticated users", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    await denied(401);
  });

  it("rejects agent sessions", async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: "fictional-agent", role: "AGENT" },
    } as never);
    await denied(403);
  });

  it("rejects revoked administrator roles", async () => {
    vi.mocked(db.user.findUnique).mockResolvedValue({
      role: "AGENT", status: "ACTIVE",
    } as never);
    await denied(403);
  });

  it("rejects inactive administrators", async () => {
    vi.mocked(db.user.findUnique).mockResolvedValue({
      role: "ADMIN", status: "INACTIVE",
    } as never);
    await denied(403);
  });

  it("rejects deleted administrators", async () => {
    vi.mocked(db.user.findUnique).mockResolvedValue(null);
    await denied(403);
  });

  it("fails closed on authorization database errors", async () => {
    vi.mocked(db.user.findUnique)
      .mockRejectedValue(new Error("Fictional database failure"));
    await denied(503);
  });

  it("checks supplier and contract ownership together", async () => {
    vi.mocked(db.supplierContract.findFirst).mockResolvedValue(null);

    expect((await download()).status).toBe(404);

    expect(db.supplierContract.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: fixture.id,
          supplierId: "fictional-supplier",
        },
      }),
    );

    expect(get).not.toHaveBeenCalled();
  });

  it("allows authorized private PDF retrieval", async () => {
    const result = await download();

    expect(result.status).toBe(200);
    expect(result.headers.get("content-type")).toBe("application/pdf");
    expect(result.headers.get("content-disposition")).toContain("inline");
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(result.headers.get("x-content-type-options")).toBe("nosniff");

    expect(get).toHaveBeenCalledWith(
      fixture.documentUrl,
      expect.objectContaining({
        access: "private",
        useCache: false,
        abortSignal: expect.any(AbortSignal),
      }),
    );

    expect(await result.text()).toContain("Fictional contract");
  });

  it.each([
    "https://example.invalid/supplier-contracts/fictional-supplier/contract.pdf",
    "http://example.private.blob.vercel-storage.com/supplier-contracts/fictional-supplier/contract.pdf",
    "https://example.private.blob.vercel-storage.com/supplier-contracts/another-supplier/contract.pdf",
    "https://example.private.blob.vercel-storage.com/finance/contract.pdf",
    fixture.documentUrl + "?token=fictional",
    "https://example.public.blob.vercel-storage.com/supplier-contracts/fictional-supplier/contract.pdf",
    "/uploads/supplier-contracts/fictional-supplier/contract.pdf",
  ])("rejects unsupported storage location %s", async (documentUrl) => {
    vi.mocked(db.supplierContract.findFirst).mockResolvedValue({
      ...fixture,
      documentUrl,
    } as never);

    expect((await download()).status).toBe(500);
    expect(get).not.toHaveBeenCalled();
  });

  it("rejects oversized registered files before retrieval", async () => {
    vi.mocked(db.supplierContract.findFirst).mockResolvedValue({
      ...fixture,
      fileSize: MAX_CONTRACT_DOWNLOAD_BYTES + 1,
    } as never);

    expect((await download()).status).toBe(413);
    expect(get).not.toHaveBeenCalled();
  });

  it("enforces the actual streamed file size", async () => {
    vi.mocked(get).mockResolvedValue(privateResult(new Uint8Array(MAX_CONTRACT_DOWNLOAD_BYTES + 1), MAX_CONTRACT_DOWNLOAD_BYTES));

    expect((await download()).status).toBe(500);
  });

  it("does not render unverified file content inline", async () => {
    vi.mocked(get).mockResolvedValue(privateResult("Fictional non-PDF content", Buffer.byteLength("Fictional non-PDF content")));

    const result = await download();

    expect(result.status).toBe(200);
    expect(result.headers.get("content-type")).toBe("application/octet-stream");
    expect(result.headers.get("content-disposition")).toContain("attachment");
  });

  it("does not disclose internal storage failures", async () => {
    vi.mocked(get).mockRejectedValue(
      new Error("Fictional confidential storage details"),
    );

    const result = await download();

    expect(result.status).toBe(500);
    expect(await result.text()).not.toContain("confidential storage details");
    expect(result.headers.get("cache-control")).toContain("no-store");
  });
});