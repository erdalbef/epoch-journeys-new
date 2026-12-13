import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  session: vi.fn(),
  origin: vi.fn(),
  limit: vi.fn(),
  bodyLimit: vi.fn(),
  search: vi.fn()
}));

vi.mock("next-auth", () => ({
  getServerSession: mocks.session
}));

vi.mock("@/lib/authOptions", () => ({
  authOptions: {}
}));

vi.mock("@/lib/security/requireAdminApiAccess", () => ({
  requireAdminApiAccess: mocks.admin
}));

vi.mock("@/lib/security/epochAiTrustedOrigin", () => ({
  isTrustedEpochAiOrigin: mocks.origin
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: mocks.limit
}));

vi.mock("@/lib/security/requestBodyLimit", () => ({
  isRequestWithinLimit: mocks.bodyLimit
}));

vi.mock("@/lib/epoch-ai/finance/existingFinancialRecords", () => ({
  findExistingFinancialRecords: mocks.search
}));

import { POST } from "./route";

const valid = {
  invoiceNumber: "TEST-2026-001",
  supplierName: "Example Test Hotel Ltd.",
  sha256: "a".repeat(64)
};

function request(
  body: unknown = valid,
  contentType = "application/json",
  raw = false
) {
  return new Request(
    "https://www.epochjourneys.com/api/admin/epoch-ai/finance/existing-records",
    {
      method: "POST",
      headers: {
        origin: "https://www.epochjourneys.com",
        "content-type": contentType
      },
      body: raw ? String(body) : JSON.stringify(body)
    }
  );
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.admin.mockResolvedValue(null);
  mocks.session.mockResolvedValue({
    user: { id: "test-admin" }
  });
  mocks.origin.mockReturnValue(true);
  mocks.limit.mockReturnValue({ allowed: true });
  mocks.bodyLimit.mockResolvedValue(true);

  mocks.search.mockResolvedValue({
    searchedReference: valid.invoiceNumber,
    entityScopeVerified: false,
    automaticAction: false,
    payables: [],
    expenses: [],
    documents: [],
    sales: []
  });
});

describe("Existing financial record search API", () => {
  it("blocks unauthorized users before searching", async () => {
    mocks.admin.mockResolvedValue(
      new Response(null, { status: 403 })
    );

    expect((await POST(request())).status).toBe(403);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("rejects untrusted origins", async () => {
    mocks.origin.mockReturnValue(false);

    expect((await POST(request())).status).toBe(403);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("requires an authenticated session", async () => {
    mocks.session.mockResolvedValue(null);

    expect((await POST(request())).status).toBe(401);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("enforces the financial search rate limit", async () => {
    mocks.limit.mockReturnValue({
      allowed: false,
      retryAfter: 60
    });

    const response = await POST(request());

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("rejects oversized requests", async () => {
    mocks.bodyLimit.mockResolvedValue(false);

    expect((await POST(request())).status).toBe(413);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("rejects non-JSON requests", async () => {
    expect((await POST(
      request(valid, "text/plain")
    )).status).toBe(415);

    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    expect((await POST(
      request("{", "application/json", true)
    )).status).toBe(400);

    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("rejects invalid or unexpected search fields", async () => {
    const invalid = [
      { ...valid, invoiceNumber: "" },
      { ...valid, invoiceNumber: "---" },
      { ...valid, invoiceNumber: "a".repeat(151) },
      { ...valid, sha256: "invalid" },
      { ...valid, supplierName: 123 },
      { ...valid, supplierName: "a".repeat(251) },
      { ...valid, entityVerified: true },
      null,
      []
    ];

    for (const body of invalid) {
      expect((await POST(request(body))).status).toBe(400);
    }

    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("returns read-only candidate results without caching", async () => {
    const response = await POST(request(valid));

    expect(response.status).toBe(200);
    expect(mocks.search).toHaveBeenCalledWith(valid);

    expect(response.headers.get("cache-control"))
      .toContain("no-store");

    expect(await response.json()).toMatchObject({
      entityScopeVerified: false,
      automaticAction: false
    });
  });

  it("reports database failures instead of false no-match results", async () => {
    mocks.search.mockRejectedValue(
      new Error("Fictional database failure")
    );

    const response = await POST(request());

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "Existing financial records could not be searched."
    });
  });
});