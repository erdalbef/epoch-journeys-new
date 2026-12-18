import { afterEach, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth";

import { reviewSavedDocuments } from "@/lib/accounting/reviewSavedDocuments";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { POST } from "./route";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/security/requireAdminApiAccess", () => ({ requireAdminApiAccess: vi.fn() }));
vi.mock("@/lib/accounting/reviewSavedDocuments", () => ({ reviewSavedDocuments: vi.fn() }));

const origin = "https://www.epochjourneys.com";

function request(from = origin, month = 9) {
  return new Request(`${origin}/api/admin/accounting/review-saved-documents?year=2026&month=${month}`, {
    method: "POST", headers: { origin: from },
  });
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

describe("review saved financial documents route", () => {
  it("enforces Admin access before reading financial documents", async () => {
    vi.mocked(requireAdminApiAccess).mockResolvedValueOnce(Response.json({}, { status: 403 }) as never);
    expect((await POST(request())).status).toBe(403);
    expect(reviewSavedDocuments).not.toHaveBeenCalled();
  });

  it("denies requests from another site", async () => {
    vi.stubEnv("NEXTAUTH_URL", origin);
    vi.mocked(requireAdminApiAccess).mockResolvedValueOnce(null);
    expect((await POST(request("https://another.example"))).status).toBe(403);
    expect(reviewSavedDocuments).not.toHaveBeenCalled();
  });

  it("rejects an invalid period and returns a private response for the authorized review", async () => {
    vi.stubEnv("NEXTAUTH_URL", origin);
    vi.mocked(requireAdminApiAccess).mockResolvedValue(null);
    expect((await POST(request(origin, 13))).status).toBe(400);
    expect(reviewSavedDocuments).not.toHaveBeenCalled();

    vi.mocked(getServerSession).mockResolvedValueOnce({ user: { id: "accounting-admin" } });
    vi.mocked(reviewSavedDocuments).mockResolvedValueOnce({ movementCount: 3 } as never);
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(reviewSavedDocuments).toHaveBeenCalledWith(2026, 9, "accounting-admin");
  });
});

it("allows the local development review without changing the production auth URL",async()=>{
  vi.stubEnv("NODE_ENV","development");vi.stubEnv("NEXTAUTH_URL",origin);
  vi.mocked(requireAdminApiAccess).mockResolvedValue(null);
  vi.mocked(getServerSession).mockResolvedValue({user:{id:"accounting-admin"}});
  vi.mocked(reviewSavedDocuments).mockResolvedValueOnce({movementCount:3} as never);
  const r=await POST(new Request("http://localhost:3000/api/admin/accounting/review-saved-documents?year=2026&month=9&scope=finance",{method:"POST",headers:{origin:"http://localhost:3000","sec-fetch-site":"same-origin"}}));
  expect(r.status).toBe(200);expect(reviewSavedDocuments).toHaveBeenCalledWith(2026,9,"accounting-admin",true);
});
it("blocks a cross-site request even when its origin value is allowlisted",async()=>{
  vi.stubEnv("NODE_ENV","development");vi.mocked(requireAdminApiAccess).mockResolvedValue(null);
  expect((await POST(new Request("http://localhost:3000/api/admin/accounting/review-saved-documents?year=2026&month=9",{method:"POST",headers:{origin:"http://localhost:3000","sec-fetch-site":"cross-site"}}))).status).toBe(403);
  expect(reviewSavedDocuments).not.toHaveBeenCalled();
});
