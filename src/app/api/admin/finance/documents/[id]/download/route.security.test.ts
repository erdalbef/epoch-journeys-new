import { beforeEach, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth";
import { get } from "@vercel/blob";
import { db } from "@/lib/db";
import { GET } from "./route";

vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@vercel/blob", () => ({ get: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: vi.fn() },
    financeDocument: { findUnique: vi.fn() },
  },
}));

const fixture = {
  id: "fictional-document",
  originalFileName: "Invoice-\u00e9.pdf",
  storagePath: "finance/fictional-invoice.pdf",
  mimeType: "application/pdf",
};

function download() {
  return GET(
    new Request("https://www.epochjourneys.com/api/admin/finance/documents/fictional-document/download"),
    { params: Promise.resolve({ id: fixture.id }) },
  );
}

async function denied(status: number) {
  const response = await download();

  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(db.financeDocument.findUnique).not.toHaveBeenCalled();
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

  vi.mocked(db.financeDocument.findUnique)
    .mockResolvedValue(fixture as never);

  vi.mocked(get).mockResolvedValue({
    stream: new Response("Fictional invoice").body,
    blob: { contentType: "application/pdf" },
  } as never);
});

describe("Private finance document download", () => {
  it("rejects unauthenticated requests", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    await denied(401);
  });

  it("rejects agent sessions", async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: "fictional-agent", role: "AGENT" },
    } as never);

    await denied(403);
  });

  it("rejects administrators whose role was revoked", async () => {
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

  it("fails closed when authorization cannot be verified", async () => {
    vi.mocked(db.user.findUnique)
      .mockRejectedValue(new Error("Fictional database failure"));

    await denied(503);
  });

  it("does not retrieve storage for missing document records", async () => {
    vi.mocked(db.financeDocument.findUnique)
      .mockResolvedValue(null);

    const response = await download();

    expect(response.status).toBe(404);
    expect(get).not.toHaveBeenCalled();
  });

  it("allows authorized private downloads without caching", async () => {
    const response = await download();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-disposition")).toContain("Invoice-%C3%A9.pdf");

    expect(get).toHaveBeenCalledWith(
      fixture.storagePath,
      { access: "private" },
    );

    expect(await response.text()).toBe("Fictional invoice");
  });

  it("does not disclose internal storage errors", async () => {
    vi.mocked(get).mockRejectedValue(
      new Error("Fictional internal storage details"),
    );

    const response = await download();

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("internal storage details");
    expect(response.headers.get("cache-control")).toContain("no-store");
  });
});
