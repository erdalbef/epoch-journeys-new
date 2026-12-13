import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  adminAccess: vi.fn(),
  session: vi.fn(),
  rateLimit: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("next-auth", () => ({
  getServerSession: mocks.session,
}));

vi.mock("@/lib/authOptions", () => ({
  authOptions: {},
}));

vi.mock("@/lib/db", () => ({
  db: {
    supplier: { findMany: mocks.findMany },
  },
}));

vi.mock("@/lib/security/requireAdminApiAccess", () => ({
  requireAdminApiAccess: mocks.adminAccess,
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: mocks.rateLimit,
}));

const supplier = {
  id: "fictional-supplier-1",
  name: "Example Test Hotel",
  legalName: "Example Test Hotel Ltd",
  type: "HOTEL",
  status: "ACTIVE",
  country: "Spain",
  city: "Madrid",
  defaultCurrency: "EUR",
};

function request(
  body: unknown = { supplierName: "Example Test Hotel" },
  origin = "https://www.epochjourneys.com",
) {
  return new Request(
    "https://www.epochjourneys.com/api/admin/epoch-ai/finance/supplier-crm-search",
    {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.adminAccess.mockResolvedValue(null);
  mocks.session.mockResolvedValue({
    user: { id: "fictional-admin" },
  });
  mocks.rateLimit.mockReturnValue({
    allowed: true,
    retryAfter: 0,
  });
  mocks.findMany.mockResolvedValue([]);
});

describe("Read-only Supplier CRM identification", () => {
  it("requires active administrator authorization", async () => {
    mocks.adminAccess.mockResolvedValue(
      Response.json({}, { status: 403 }),
    );

    expect((await POST(request())).status).toBe(403);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("rejects untrusted origins", async () => {
    expect((await POST(
      request({ supplierName: "Hotel" }, "https://example.com"),
    )).status).toBe(403);

    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("requires an authenticated session", async () => {
    mocks.session.mockResolvedValue(null);

    expect((await POST(request())).status).toBe(401);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("enforces search rate limits", async () => {
    mocks.rateLimit.mockReturnValue({
      allowed: false,
      retryAfter: 60,
    });

    expect((await POST(request())).status).toBe(429);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("rejects oversized requests", async () => {
    expect((await POST(
      request({ supplierName: "A".repeat(5000) }),
    )).status).toBe(413);

    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("rejects invalid names and unexpected fields", async () => {
    expect((await POST(
      request({ supplierName: " " }),
    )).status).toBe(400);

    expect((await POST(
      request({ supplierName: "Hotel", approved: true }),
    )).status).toBe(400);

    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("searches both commercial and legal names", async () => {
    mocks.findMany.mockResolvedValue([supplier]);

    const response = await POST(
      request({ supplierName: " Example Test Hotel Ltd " }),
    );

    expect(response.status).toBe(200);

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            {
              name: {
                equals: "Example Test Hotel Ltd",
                mode: "insensitive",
              },
            },
            {
              legalName: {
                equals: "Example Test Hotel Ltd",
                mode: "insensitive",
              },
            },
          ],
        },
        take: 11,
      }),
    );

    expect(await response.json()).toMatchObject({
      matchStatus: "SINGLE_CANDIDATE",
      candidates: [supplier],
      identityVerified: false,
      automaticAction: false,
    });

    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("reports no match without verifying supplier identity", async () => {
    const response = await POST(request());

    expect(await response.json()).toMatchObject({
      matchStatus: "NO_MATCH",
      candidates: [],
      identityVerified: false,
      automaticAction: false,
    });
  });

  it("preserves inactive and ambiguous supplier candidates", async () => {
    mocks.findMany.mockResolvedValue([
      supplier,
      { ...supplier, id: "fictional-2", status: "INACTIVE" },
    ]);

    const response = await POST(request());
    const result = await response.json();

    expect(result.matchStatus).toBe("MULTIPLE_CANDIDATES");
    expect(result.candidates).toHaveLength(2);
    expect(result.candidates[1].status).toBe("INACTIVE");
  });

  it("limits returned candidates and reports truncation", async () => {
    mocks.findMany.mockResolvedValue(
      Array.from({ length: 11 }, (_, i) => ({
        ...supplier,
        id: `fictional-${i}`,
      })),
    );

    const response = await POST(request());
    const result = await response.json();

    expect(result.candidates).toHaveLength(10);
    expect(result.truncated).toBe(true);
  });

  it("reports database failure rather than false no-match", async () => {
    mocks.findMany.mockRejectedValue(
      new Error("Fictional database failure"),
    );

    const response = await POST(request());

    expect(response.status).toBe(500);
    expect(await response.json()).not.toHaveProperty("matchStatus");
  });
});
