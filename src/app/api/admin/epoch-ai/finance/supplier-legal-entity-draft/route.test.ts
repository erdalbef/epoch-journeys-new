import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
const mocks = vi.hoisted(() => ({ admin: vi.fn(), session: vi.fn(), rate: vi.fn(), prepare: vi.fn(), check: vi.fn(), register: vi.fn(), gate: vi.fn(), history: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: mocks.session }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/security/requireAdminApiAccess", () => ({ requireAdminApiAccess: mocks.admin }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mocks.rate }));
vi.mock("@/lib/epoch-ai/finance/supplierLegalEntityDraftService", () => ({
  prepareSupplierLegalEntityDraft: mocks.prepare, checkSupplierLegalEntityDraft: mocks.check,
}));
vi.mock("@/lib/epoch-ai/finance/registerSupplierLegalEntityDraft", () => ({ registerSupplierLegalEntityDraft: mocks.register }));
vi.mock("@/lib/epoch-ai/finance/supplierLegalEntityDraftPilot", () => ({ legalEntityDraftWritesEnabled: mocks.gate }));
vi.mock("@/lib/epoch-ai/finance/readSupplierLegalEntityHistory", () => ({ readSupplierLegalEntityHistory: mocks.history }));
import { POST } from "./route";
const input = { action: "PREPARE", supplierId: "hotel", contractId: "doc" };
function call(body: unknown = input, origin = "https://www.epochjourneys.com", site = "same-origin") {
  return POST(new Request("https://www.epochjourneys.com/api/admin/epoch-ai/finance/supplier-legal-entity-draft", {
    method: "POST", headers: { "content-type": "application/json", origin, "sec-fetch-site": site }, body: JSON.stringify(body),
  }));
}
beforeEach(() => {
  vi.resetAllMocks(); mocks.admin.mockResolvedValue(null); mocks.session.mockResolvedValue({ user: { id: "admin" } });
  mocks.gate.mockReturnValue(false);
  mocks.rate.mockReturnValue({ allowed: true }); mocks.prepare.mockResolvedValue({ ok: true, writeEnabled: false });
});
describe("Admin legal entity draft API", () => {
  it("requires active admin authorization", async () => {
    mocks.admin.mockResolvedValue(NextResponse.json({}, { status: 403 }));
    const response = await call();
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("rejects untrusted origin and cross-site requests", async () => {
    expect((await call(input, "https://untrusted.invalid")).status).toBe(403);
    expect((await call(input, "https://www.epochjourneys.com", "cross-site")).status).toBe(403);
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("requires a session identifier", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
  });
  it("enforces rate and request body limits", async () => {
    mocks.rate.mockReturnValueOnce({ allowed: false, retryAfter: 60 });
    expect((await call()).status).toBe(429);
    expect((await call({ ...input, large: "a".repeat(9000) })).status).toBe(413);
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("rejects every registration and role approval attempt before evidence lookup", async () => {
    for (const action of ["REGISTER", "APPROVE", "SAVE", "VERIFY"]) {
      expect((await call({ ...input, action })).status).toBe(400);
    }
    expect(mocks.prepare).not.toHaveBeenCalled(); expect(mocks.check).not.toHaveBeenCalled();
  });
  it("rejects extra or missing request fields", async () => {
    expect((await call({ ...input, fingerprint: "a".repeat(64) })).status).toBe(400);
    expect((await call({ action: "PREPARE", supplierId: "hotel" })).status).toBe(400);
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("calls only the read-only preparation service", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, writeEnabled: false });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.prepare).toHaveBeenCalledWith("hotel", "doc");
  });
  it("returns conflict for stale evidence and sanitizes unexpected errors", async () => {
    mocks.prepare.mockResolvedValueOnce({ ok: false, code: "SOURCE_CHANGED" }).mockRejectedValueOnce(new Error("secret"));
    expect((await call()).status).toBe(409);
    const response = await call();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("secret");
  });
});

const registration = {
  action: "REGISTER", approved: true, approval: { decision: "CREATE" }, input: {
    source: { supplierId: "hotel", contractId: "doc", supplierUpdatedAt: "2026-12-16T00:00:00.000Z",
      sourceUpdatedAt: "2026-12-16T00:00:00.000Z", sourceVersion: 1, sourceReference: "doc.pdf", sourceFingerprint: "a".repeat(64) },
    role: "INVOICING", jurisdictionCode: "PT",
    legalName: { candidateIndex: 0, expectedValue: "Example Lda" },
    vat: { candidateIndex: 1, expectedValue: "PT 123456789" },
    invoiceAddress: null, invoicePostalCode: null, originalDocumentReviewed: true, sameEntityEvidenceReviewed: true,
  },
};
describe("Controlled draft registration API", () => {
  it("keeps valid registration locked before the service when the release is disabled", async () => {
    expect((await call(registration)).status).toBe(503);
    expect(mocks.register).not.toHaveBeenCalled();
  });
  it("requires explicit approval and rejects an injected actor or verification status", async () => {
    mocks.gate.mockReturnValue(true);
    expect((await call({ ...registration, approved: false })).status).toBe(400);
    expect((await call({ ...registration, actorId: "someone-else" })).status).toBe(400);
    expect((await call({ ...registration, input: { ...registration.input, status: "VERIFIED" } })).status).toBe(400);
    expect(mocks.register).not.toHaveBeenCalled();
  });
  it("uses the authorized session actor and forwards only strict draft approval", async () => {
    mocks.gate.mockReturnValue(true);
    mocks.register.mockResolvedValue({ ok: true, writeEnabled: false });
    expect((await call(registration)).status).toBe(200);
    expect(mocks.register).toHaveBeenCalledWith("admin", { approved: true, input: registration.input, approval: registration.approval });
  });
  it("returns conflict for duplicates and does not retry an unknown save outcome", async () => {
    mocks.gate.mockReturnValue(true);
    mocks.register.mockResolvedValueOnce({ ok: false, code: "DUPLICATE_REVIEW_REQUIRED" })
      .mockResolvedValueOnce({ ok: false, code: "SAVE_OUTCOME_UNKNOWN" });
    expect((await call(registration)).status).toBe(409);
    const unknown = await call(registration);
    expect(unknown.status).toBe(500);
    expect(await unknown.json()).toMatchObject({ code: "SAVE_OUTCOME_UNKNOWN", writeEnabled: false });
    expect(mocks.register).toHaveBeenCalledTimes(2);
  });
});

it("allows supplier-scoped history reads with write release locked and rejects injected entity IDs", async () => {
  mocks.history.mockResolvedValue({ ok: true, supplierId: "hotel", roles: [], taxes: [], events: [], truncated: false });
  expect((await call({ action: "HISTORY", supplierId: "hotel" })).status).toBe(200);
  expect(mocks.history).toHaveBeenCalledWith("hotel");
  expect((await call({ action: "HISTORY", supplierId: "hotel", entityId: "other" })).status).toBe(400);
  expect(mocks.history).toHaveBeenCalledTimes(1);
});
it("rejects link approval without exact existing identity snapshot", async () => {
  mocks.gate.mockReturnValue(true);
  expect((await call({ ...registration, approval: { decision: "LINK", legalEntityId: "entity" } })).status).toBe(400);
  expect(mocks.register).not.toHaveBeenCalled();
});
