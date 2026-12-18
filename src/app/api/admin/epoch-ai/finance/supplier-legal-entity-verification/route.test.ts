import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
const mocks = vi.hoisted(() => ({ admin: vi.fn(), session: vi.fn(), rate: vi.fn(), review: vi.fn(), approve:vi.fn(), gate:vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: mocks.session }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/security/requireAdminApiAccess", () => ({ requireAdminApiAccess: mocks.admin }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mocks.rate }));
vi.mock("@/lib/epoch-ai/finance/readSupplierLegalEntityVerification", () => ({reviewSupplierLegalEntityVerification:mocks.review}));
vi.mock("@/lib/epoch-ai/finance/approveSupplierOfficialVerification",()=>({approveSupplierOfficialVerification:mocks.approve}));
vi.mock("@/lib/epoch-ai/finance/supplierLegalEntityVerificationPilot",()=>({officialVerificationPilotEnabled:mocks.gate}));
import { POST } from "./route";
const input = { action: "PREPARE", selector:{supplierId:"hotel",legalEntityId:"entity",target:"ENTITY",targetId:"entity"} };
function call(body: unknown = input, origin = "https://www.epochjourneys.com", site = "same-origin") {
  return POST(new Request("https://www.epochjourneys.com/api/admin/epoch-ai/finance/supplier-legal-entity-verification", {
    method: "POST", headers: { "content-type": "application/json", origin, "sec-fetch-site": site }, body: JSON.stringify(body),
  }));
}
beforeEach(() => {
  vi.resetAllMocks(); mocks.admin.mockResolvedValue(null); mocks.session.mockResolvedValue({ user: { id: "admin" } });
  mocks.rate.mockReturnValue({ allowed: true }); mocks.gate.mockReturnValue(false); mocks.review.mockResolvedValue({ ok: true, writeEnabled: false });
});
describe("Admin independent verification API", () => {
  it("requires active admin authorization", async () => {
    mocks.admin.mockResolvedValue(NextResponse.json({}, { status: 403 }));
    const response = await call();
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.review).not.toHaveBeenCalled();
  });
  it("rejects untrusted origin and cross-site requests", async () => {
    expect((await call(input, "https://untrusted.invalid")).status).toBe(403);
    expect((await call(input, "https://www.epochjourneys.com", "cross-site")).status).toBe(403);
    expect(mocks.review).not.toHaveBeenCalled();
  });
  it("requires a session identifier", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
  });
  it("enforces rate and request body limits", async () => {
    mocks.rate.mockReturnValueOnce({ allowed: false, retryAfter: 60 });
    expect((await call()).status).toBe(429);
    expect((await call({ ...input, large: "a".repeat(9000) })).status).toBe(413);
    expect(mocks.review).not.toHaveBeenCalled();
  });
  it("rejects every registration and role approval attempt before evidence lookup", async () => {
    for (const action of ["REGISTER", "APPROVE", "SAVE", "VERIFY"]) {
      expect((await call({ ...input, action })).status).toBe(400);
    }
    expect(mocks.review).not.toHaveBeenCalled();
  });
  it("rejects extra or missing request fields", async () => {
    expect((await call({ ...input, fingerprint: "a".repeat(64) })).status).toBe(400);
    expect((await call({ action: "PREPARE", supplierId: "hotel" })).status).toBe(400);
    expect(mocks.review).not.toHaveBeenCalled();
  });
  it("calls only the read-only preparation service", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, writeEnabled: false });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.review).toHaveBeenCalledWith(input);
  });
  it("returns conflict for stale evidence and sanitizes unexpected errors", async () => {
    mocks.review.mockResolvedValueOnce({ ok: false, code: "SOURCE_CHANGED" }).mockRejectedValueOnce(new Error("secret"));
    expect((await call()).status).toBe(409);
    const response = await call();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("secret");
  });
});


const approval={action:"APPROVE_OFFICIAL",selector:input.selector,snapshotToken:"a".repeat(64),evidenceCheckToken:"b".repeat(64),approved:true,
  evidence:{authority:"Registry",officialUrl:"https://registry.example.org",reference:"ref",reviewedOn:"2026-12-16",legalName:"Example Lda",jurisdictionCode:"PT",registrationNumber:"123456789",independentlyReviewed:true}};
describe("Controlled official verification route",()=>{
  it("rejects valid approval before writing when release is locked",async()=>{
    expect((await call(approval)).status).toBe(503);expect(mocks.approve).not.toHaveBeenCalled();
  });
  it("requires explicit approval, strict evidence and rejects commercial roles",async()=>{
    mocks.gate.mockReturnValue(true);
    expect((await call({...approval,approved:false})).status).toBe(400);
    expect((await call({...approval,actorId:"other"})).status).toBe(400);
    expect((await call({...approval,selector:{...approval.selector,target:"ROLE_ASSIGNMENT",targetId:"role"}})).status).toBe(400);
    expect(mocks.approve).not.toHaveBeenCalled();
  });
  it("forwards only the authenticated administrator as actor",async()=>{
    mocks.gate.mockReturnValue(true);mocks.approve.mockResolvedValue({ok:true,stage:"APPROVE_OFFICIAL"});
    expect((await call(approval)).status).toBe(200);
    expect(mocks.approve).toHaveBeenCalledWith("admin",approval);
  });
  it("reports uncertain commit without allowing a silent retry",async()=>{
    mocks.gate.mockReturnValue(true);mocks.approve.mockResolvedValue({ok:false,code:"SAVE_OUTCOME_UNKNOWN"});
    const r=await call(approval);expect(r.status).toBe(500);expect(await r.text()).toContain("do not resubmit");
  });
});
