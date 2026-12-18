import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const m = vi.hoisted(() => ({
  admin: vi.fn(), session: vi.fn(), rate: vi.fn(), gate: vi.fn(), apply: vi.fn(),
  history: vi.fn(), cursor: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/security/requireAdminApiAccess", () => ({ requireAdminApiAccess: m.admin }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: m.rate }));
vi.mock("@/lib/db", () => ({ db: { supplierProfileAmendmentEvent: { findMany: m.history, findFirst: m.cursor } } }));
vi.mock("@/lib/epoch-ai/finance/supplierAmendmentReleaseGate", () => ({ supplierAmendmentWritesEnabled: m.gate }));
// Keep the real approval input schema; replace the write service only.
vi.mock("@/lib/epoch-ai/finance/applySupplierContractAmendment", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/epoch-ai/finance/applySupplierContractAmendment")>();
  return { ...actual, applySupplierContractAmendment: m.apply };
});

import { GET, POST } from "./route";

const root = "https://www.epochjourneys.com/api/admin/epoch-ai/finance/supplier-amendments";
const supplierId = "fictional-supplier";
const stamp = new Date("2026-12-15T10:00:00Z");
const request = {
  supplierId, contractId: "fictional-contract", fieldName: "email", candidateIndex: 2,
  expectedValue: "contact@example.invalid", expectedCurrentValue: null,
  expectedSupplierUpdatedAt: stamp.toISOString(), sourceFingerprint: "a".repeat(64),
  sourceVersion: 1, sourceUpdatedAt: stamp.toISOString(), approved: true,
  originalDocumentReviewed: true, independentEvidenceReviewed: true,
  verificationMethod: "DIRECT_SUPPLIER_CONFIRMATION", verificationReference: "Fictional confirmation",
};
const row = {
  id: "fictional-event", proposalId: "fictional-proposal", fieldName: "email",
  previousValue: null, newValue: request.expectedValue, actorId: "fictional-admin",
  actor: { fullName: "Fictional Administrator" }, createdAt: stamp, sourceType: "SUPPLIER_CONTRACT",
  sourceContractId: request.contractId, sourceReference: "contract.pdf", sourceLine: 7,
  sourceFingerprint: request.sourceFingerprint, verificationMethod: request.verificationMethod,
  verificationReference: request.verificationReference, verificationStatus: "ADMIN_VERIFIED",
};
function get(query = `supplierId=${supplierId}`, headers?: HeadersInit) {
  return GET(new Request(`${root}?${query}`, { headers }));
}
function post(body: unknown = request, origin: string | null = "https://www.epochjourneys.com") {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (origin) headers.set("Origin", origin);
  return POST(new Request(root, { method: "POST", headers, body: JSON.stringify(body) }));
}

beforeEach(() => {
  vi.resetAllMocks();
  m.admin.mockResolvedValue(null);
  m.session.mockResolvedValue({ user: { id: "fictional-admin" } });
  m.rate.mockReturnValue({ allowed: true });
  m.gate.mockReturnValue(false);
  m.history.mockResolvedValue([row]);
  m.cursor.mockResolvedValue({ id: row.id });
  m.apply.mockResolvedValue({
    ok: true, proposalId: row.proposalId, eventId: row.id, updatedAt: stamp,
    supplierId, fieldName: request.fieldName, automaticAction: false,
    independentVerificationPerformedBySystem: false,
  });
});

describe("Supplier amendment approval and history release boundaries", () => {
  it("returns locked availability without querying absent audit tables", async () => {
    const result = await get();
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await result.json()).toEqual({ supplierId, writeEnabled: false, historyAvailable: false, events: [], nextCursor: null });
    expect(m.history).not.toHaveBeenCalled();
    expect(m.cursor).not.toHaveBeenCalled();
  });

  it.each(["legalName", "taxNumber", "address", "postalCode"])("rejects legacy %s approval even with release enabled", async fieldName => {
    m.gate.mockReturnValue(true);
    const result = await post({ ...request, fieldName });
    expect(result.status).toBe(422);
    expect(await result.json()).toMatchObject({ code: "LEGAL_ENTITY_REVIEW_REQUIRED" });
    expect(m.apply).not.toHaveBeenCalled();
  });

  it("does not invoke the service while locked", async () => {
    expect(await (await post()).json()).toMatchObject({ code: "WRITE_RELEASE_LOCKED" });
    expect(m.apply).not.toHaveBeenCalled();
  });

  it.each([401,403,503])("denies unauthorized requests (%s)", async status => {
    m.admin.mockResolvedValue(NextResponse.json({ error: "Denied" }, { status }));
    expect((await get()).status).toBe(status);
    expect((await post()).status).toBe(status);
    expect(m.history).not.toHaveBeenCalled();
    expect(m.apply).not.toHaveBeenCalled();
  });

  it("rejects missing or foreign POST origin", async () => {
    expect((await post(request, null)).status).toBe(403);
    expect((await post(request, "https://attacker.invalid")).status).toBe(403);
    expect(m.apply).not.toHaveBeenCalled();
  });

  it("rejects foreign history origin and cross-site request", async () => {
    expect((await get(undefined, { Origin: "https://attacker.invalid" })).status).toBe(403);
    expect((await get(undefined, { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect(m.history).not.toHaveBeenCalled();
  });

  it("requires session actor", async () => {
    m.session.mockResolvedValue(null);
    expect((await post()).status).toBe(401);
    expect((await get()).status).toBe(401);
  });

  it("rate limits both methods", async () => {
    m.rate.mockReturnValue({ allowed: false, retryAfter: 12 });
    expect((await get()).status).toBe(429);
    expect((await post()).headers.get("Retry-After")).toBe("12");
  });

  it.each(["supplierId=../wrong", "supplierId=a&supplierId=b", "supplierId=a&other=b", "cursor=x"])("rejects malformed history parameters %s", async query => {
    expect((await get(query)).status).toBe(400);
    expect(m.history).not.toHaveBeenCalled();
  });

  it("only selects supplier-scoped applied audit events, no storage URL", async () => {
    m.gate.mockReturnValue(true);
    const response = await get();
    const data = await response.json();
    expect(response.status).toBe(200);
    expect(data.events[0]).toMatchObject({ eventId: row.id, actorName: row.actor.fullName, previousValue: null, newValue: row.newValue });
    expect(m.history).toHaveBeenCalledWith(expect.objectContaining({
      where: { supplierId, eventType: "APPLIED", sourceType: "SUPPLIER_CONTRACT" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 26,
    }));
    expect(m.history.mock.calls[0][0].select).not.toHaveProperty("sourceUrl");
  });

  it("emits a scoped continuation cursor and checks it before pagination", async () => {
    m.gate.mockReturnValue(true);
    const rows = Array.from({ length: 26 }, (_, i) => ({ ...row, id: `fictional-event-${i}` }));
    m.history.mockResolvedValue(rows);
    const data = await (await get()).json();
    expect(data.events).toHaveLength(25);
    expect(data.nextCursor).toBe(rows[24].id);
    m.cursor.mockResolvedValue({ id: rows[24].id });
    await get(`supplierId=${supplierId}&cursor=${rows[24].id}`);
    expect(m.cursor).toHaveBeenCalledWith({ where: { supplierId, eventType: "APPLIED", sourceType: "SUPPLIER_CONTRACT", id: rows[24].id }, select: { id: true } });
    expect(m.history).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: { id: rows[24].id }, skip: 1 }));
  });

  it("rejects foreign or missing cursor without listing", async () => {
    m.gate.mockReturnValue(true); m.cursor.mockResolvedValue(null);
    expect((await get(`supplierId=${supplierId}&cursor=foreign`)).status).toBe(400);
    expect(m.history).not.toHaveBeenCalled();
  });

  it("fails closed when database schema or history unavailable", async () => {
    m.gate.mockReturnValue(true);
    m.history.mockRejectedValue(new Error("Fictional secret connection"));
    const result = await get();
    expect(result.status).toBe(503);
    expect(JSON.stringify(await result.json())).not.toContain("secret connection");
  });

  it.each([{ actorId: "spoofed-admin" }, { approved: false }, { independentEvidenceReviewed: false },
    { fieldName: "bankAccount" }, { sourceFingerprint: "invalid" }])("rejects invalid write fields %j", async patch => {
    m.gate.mockReturnValue(true);
    expect((await post({ ...request, ...patch })).status).toBe(400);
    expect(m.apply).not.toHaveBeenCalled();
  });

  it("enforces body size before calling write service", async () => {
    m.gate.mockReturnValue(true);
    expect((await post({ ...request, verificationReference: "x".repeat(9000) })).status).toBe(413);
    expect(m.apply).not.toHaveBeenCalled();
  });

  it("uses authenticated actor and exact validated approval, not browser actor", async () => {
    m.gate.mockReturnValue(true);
    const result = await post();
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ ok: true, supplierId, fieldName: "email", eventId: row.id, updatedAt: stamp.toISOString() });
    expect(m.apply).toHaveBeenCalledWith("fictional-admin", request);
  });

  it("conflict response requires a fresh review", async () => {
    m.gate.mockReturnValue(true); m.apply.mockResolvedValue({ ok: false, code: "CRM_CHANGED" });
    const result = await post();
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ code: "CRM_CHANGED" });
  });

  it("does not confirm invalid or mismatching success", async () => {
    m.gate.mockReturnValue(true);
    m.apply.mockResolvedValue({ ok: true, supplierId: "different", updatedAt: stamp });
    expect((await post()).status).toBe(503);
  });
});
