import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  user: vi.fn(),
  search: vi.fn()
}));

vi.mock("server-only", () => ({}));

vi.mock("next-auth", () => ({
  getServerSession: mocks.session
}));

vi.mock("@/lib/authOptions", () => ({
  authOptions: {}
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: mocks.user }
  }
}));

vi.mock("@/lib/epoch-ai/finance/existingFinancialRecords", () => ({
  findExistingFinancialRecords: mocks.search
}));

import { POST } from "./route";

const origin = "https://www.epochjourneys.com";

const valid = {
  invoiceNumber: "TEST-2026-001",
  supplierName: "Example Test Hotel Ltd."
};

let sequence = 0;

function request(
  source: string | null = origin,
  body: unknown = valid
) {
  const headers = new Headers({
    "Content-Type": "application/json"
  });

  if (source !== null) headers.set("origin", source);

  return new Request(
    origin + "/api/admin/epoch-ai/finance/existing-records",
    {
      method: "POST",
      headers,
      body: JSON.stringify(body)
    }
  );
}

beforeEach(() => {
  vi.resetAllMocks();

  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("EPOCH_ALLOWED_ORIGINS", "");

  mocks.session.mockResolvedValue({
    user: {
      id: `security-test-admin-${++sequence}`,
      role: "ADMIN"
    }
  });

  mocks.user.mockResolvedValue({
    role: "ADMIN",
    status: "ACTIVE"
  });

  mocks.search.mockResolvedValue({
    searchedReference: valid.invoiceNumber,
    automaticAction: false,
    entityScopeVerified: false,
    payables: [],
    expenses: [],
    documents: [],
    sales: [],
    truncated: {
      payables: false,
      expenses: false,
      documents: false,
      sales: false
    },
    limitations: []
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Financial search security boundaries", () => {
  it("rejects unauthenticated requests", async () => {
    mocks.session.mockResolvedValue(null);

    expect((await POST(request())).status).toBe(401);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("rejects non-administrator sessions", async () => {
    mocks.session.mockResolvedValue({
      user: { id: "test-agent", role: "AGENT" }
    });

    expect((await POST(request())).status).toBe(403);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("rejects administrators whose role has been revoked", async () => {
    mocks.user.mockResolvedValue({
      role: "AGENT",
      status: "ACTIVE"
    });

    expect((await POST(request())).status).toBe(403);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("rejects inactive administrators", async () => {
    mocks.user.mockResolvedValue({
      role: "ADMIN",
      status: "INACTIVE"
    });

    expect((await POST(request())).status).toBe(403);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("rejects deleted administrator accounts", async () => {
    mocks.user.mockResolvedValue(null);

    expect((await POST(request())).status).toBe(403);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("fails closed when authorization cannot be verified", async () => {
    mocks.user.mockRejectedValue(
      new Error("Fictional authorization database failure")
    );

    expect((await POST(request())).status).toBe(503);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("rejects missing and untrusted production origins", async () => {
    for (const source of [
      null,
      "https://example.invalid",
      "http://localhost:3000",
      "http://www.epochjourneys.com",
      "https://www.epochjourneys.com.example.invalid"
    ]) {
      expect((await POST(request(source))).status).toBe(403);
    }

    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("rejects an oversized actual request body", async () => {
    const response = await POST(request(origin, {
      ...valid,
      supplierName: "a".repeat(5000)
    }));

    expect(response.status).toBe(413);
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it("enforces the actual per-instance request limit", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await POST(request())).status).toBe(200);
    }

    const response = await POST(request());

    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After")))
      .toBeGreaterThan(0);

    expect(mocks.search).toHaveBeenCalledTimes(20);
  });

  it("allows an active administrator with a valid request", async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control"))
      .toContain("no-store");

    expect(mocks.user).toHaveBeenCalled();
    expect(mocks.search).toHaveBeenCalledTimes(1);

    expect(await response.json()).toMatchObject({
      automaticAction: false,
      entityScopeVerified: false
    });
  });
});