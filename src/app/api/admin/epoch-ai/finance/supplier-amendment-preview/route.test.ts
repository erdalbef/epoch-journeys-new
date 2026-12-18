import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  session: vi.fn(),
  rate: vi.fn(),
  evidence: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: mocks.session }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/security/requireAdminApiAccess", () => ({
  requireAdminApiAccess: mocks.admin,
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: mocks.rate }));
vi.mock("@/lib/epoch-ai/finance/loadSupplierContractAmendmentEvidence", () => ({
  loadSupplierContractAmendmentEvidence: mocks.evidence,
}));

import { POST } from "./route";

const input = {
  supplierId: "fictional-hotel",
  contractId: "fictional-contract",
};
const origin = "https://www.epochjourneys.com";
const stamp = new Date("2026-12-15T10:00:00Z");
const fingerprint = "a".repeat(64);
const candidate = {
  candidateIndex: 3,
  value: "contact@example.invalid",
  sourceLine: 28,
  attribution: "UNASSIGNED",
};
const evidence = {
  ok: true,
  supplierId: input.supplierId,
  supplierUpdatedAt: stamp,
  sourceType: "SUPPLIER_CONTRACT",
  sourceRecordId: input.contractId,
  sourceSupplierId: input.supplierId,
  sourceReference: "fictional.pdf",
  sourceVersion: 1,
  sourceUpdatedAt: stamp,
  sourceFingerprint: fingerprint,
  extractionLimited: false,
  documentUrl: "https://private.example.invalid/secret.pdf",
  enrichment: {
    proposals: [{
      field: "email",
      currentValue: "old@example.invalid",
      reason: "POSSIBLE_CORRECTION",
      verificationPolicy: "CONTACT_OWNERSHIP_AND_PURPOSE",
      candidates: [candidate],
    }],
    summary: { missingValues: 0, possibleCorrections: 1, conflictingFields: 0 },
  },
};

function call(body: unknown = input, requestOrigin: string | null = origin) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (requestOrigin !== null) headers.set("Origin", requestOrigin);
  return POST(new Request("https://www.epochjourneys.com/api/admin/epoch-ai/finance/supplier-amendment-preview", {
    method: "POST", headers, body: JSON.stringify(body),
  }));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockResolvedValue(null);
  mocks.session.mockResolvedValue({ user: { id: "fictional-admin" } });
  mocks.rate.mockReturnValue({ allowed: true });
  mocks.evidence.mockResolvedValue(evidence);
});

describe("Read-only supplier amendment preparation", () => {
  it("returns server-derived candidates with exact source binding and no writes", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const body = await response.json();
    expect(body).toMatchObject({
      supplierId: input.supplierId,
      expectedSupplierUpdatedAt: stamp.toISOString(),
      source: { contractId: input.contractId, fingerprint, version: 1, updatedAt: stamp.toISOString() },
      proposals: [{
        fieldName: "email", currentValue: "old@example.invalid",
        candidateValues: [candidate], selectedCandidateIndex: null,
        ownershipVerified: false,
      }],
      originalDocumentReviewRequired: true,
      independentEvidenceReviewRequired: true,
      supplierIdentityVerified: false,
      proposalPersisted: false, externalAiUsed: false, automaticAction: false, writeEnabled: false,
    });
    expect(JSON.stringify(body)).not.toContain(evidence.documentUrl);
    expect(mocks.evidence).toHaveBeenCalledWith(input);
    expect(mocks.rate).toHaveBeenCalledWith("epoch-ai-supplier-amendment-preview:fictional-admin", 10, 600000);
  });

  it("returns only contact proposals and recalculates counts, keeping source candidate indices", async () => {
    mocks.evidence.mockResolvedValue({ ...evidence, enrichment: {
      proposals: [...["legalName", "taxNumber", "address", "postalCode"].map(field => ({
        ...evidence.enrichment.proposals[0], field, reason: "MISSING_VALUE",
        currentValue: null, candidates: [{ ...candidate, candidateIndex: 1 }],
      })), ...evidence.enrichment.proposals],
      summary: { missingValues: 4, possibleCorrections: 1, conflictingFields: 0 },
    } });
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      proposals: [{ fieldName: "email", candidateValues: [candidate] }],
      summary: { missingValues: 0, possibleCorrections: 1, conflictingFields: 0 },
      writeEnabled: false,
    });
  });

  it("honors active administrator authorization failures", async () => {
    for (const status of [401, 403, 503]) {
      mocks.admin.mockResolvedValue(NextResponse.json({ error: "Denied" }, { status }));
      const response = await call();
      expect(response.status).toBe(status);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    }
    expect(mocks.evidence).not.toHaveBeenCalled();
  });

  it("rejects missing or untrusted origins", async () => {
    for (const value of [null, "https://fictional-attacker.invalid"]) {
      expect((await call(input, value)).status).toBe(403);
    }
    expect(mocks.evidence).not.toHaveBeenCalled();
  });

  it("requires an authenticated actor", async () => {
    mocks.session.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
    expect(mocks.evidence).not.toHaveBeenCalled();
  });

  it("enforces per-admin rate limits", async () => {
    mocks.rate.mockReturnValue({ allowed: false, retryAfter: 30 });
    const response = await call();
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(mocks.evidence).not.toHaveBeenCalled();
  });

  it("rejects excessive request bodies before loading evidence", async () => {
    expect((await call({ ...input, extra: "a".repeat(5000) })).status).toBe(413);
    expect(mocks.evidence).not.toHaveBeenCalled();
  });

  it("rejects browser-controlled values, identifiers and write requests", async () => {
    for (const invalid of [
      { ...input, value: "fake" },
      { ...input, sourceFingerprint: fingerprint },
      { ...input, documentUrl: evidence.documentUrl },
      { ...input, approved: true },
      { ...input, supplierId: "../bad" },
      { ...input, actorId: "another-admin" },
      { supplierId: input.supplierId },
    ]) {
      expect((await call(invalid)).status).toBe(400);
    }
    expect(mocks.evidence).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(new Request("https://www.epochjourneys.com/preview", {
      method: "POST", headers: { Origin: origin }, body: "{",
    }));
    expect(response.status).toBe(400);
    expect(mocks.evidence).not.toHaveBeenCalled();
  });

  it("rejects source and supplier mismatches", async () => {
    for (const extra of [
      { supplierId: "other" }, { sourceSupplierId: "other" },
      { sourceRecordId: "other" }, { sourceType: "FINANCE_DOCUMENT" },
    ]) {
      mocks.evidence.mockResolvedValue({ ...evidence, ...extra });
      expect((await call()).status).toBe(409);
    }
  });

  it("blocks approval preparation when extraction is limited", async () => {
    mocks.evidence.mockResolvedValue({ ...evidence, extractionLimited: true });
    const response = await call();
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toMatchObject({ code: "EXTRACTION_LIMITED", writeEnabled: false });
    expect(body.proposals).toBeUndefined();
  });

  it("maps evidence failures without revealing private details", async () => {
    for (const [code, status] of [
      ["SOURCE_NOT_FOUND", 404], ["SUPPLIER_NOT_FOUND", 404],
      ["SOURCE_CHANGED", 409], ["SOURCE_SIZE_CHANGED", 409],
      ["SIZE_LIMIT", 413], ["UNREADABLE_DOCUMENT", 422],
      ["UNSUPPORTED_FORMAT", 422], ["INVALID_DOCUMENT_FORMAT", 422],
      ["EVIDENCE_READ_FAILED", 500],
    ] as const) {
      mocks.evidence.mockResolvedValue({ ok: false, code, privateDetail: evidence.documentUrl });
      const response = await call();
      expect(response.status).toBe(status);
      expect(await response.text()).not.toContain(evidence.documentUrl);
    }
  });

  it("returns an empty preview when no CRM changes are proposed", async () => {
    mocks.evidence.mockResolvedValue({ ...evidence, enrichment: {
      proposals: [], summary: { missingValues: 0, possibleCorrections: 0, conflictingFields: 0 },
    } });
    const response = await call();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ proposals: [], writeEnabled: false });
  });

  it("fails closed on unexpected service errors", async () => {
    mocks.evidence.mockRejectedValue(new Error(evidence.documentUrl));
    const response = await call();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain(evidence.documentUrl);
  });
});
