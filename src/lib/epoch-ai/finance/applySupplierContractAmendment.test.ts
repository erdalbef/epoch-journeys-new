import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  gate: vi.fn(), actor: vi.fn(), contract: vi.fn(), evidence: vi.fn(),
  lock: vi.fn(), txActor: vi.fn(), txContract: vi.fn(), supplier: vi.fn(),
  createProposal: vi.fn(), createEvent: vi.fn(), updateSupplier: vi.fn(),
  updateProposal: vi.fn(), transaction: vi.fn(), rollback: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@prisma/client", () => ({
  Prisma: { TransactionIsolationLevel: { Serializable: "Serializable" } },
}));
vi.mock("./supplierAmendmentReleaseGate", () => ({
  supplierAmendmentWritesEnabled: m.gate,
}));
vi.mock("./loadSupplierContractAmendmentEvidence", () => ({
  loadSupplierContractAmendmentEvidence: m.evidence,
}));
vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: m.actor },
    supplierContract: { findFirst: m.contract },
    $transaction: m.transaction,
  },
}));

import { applySupplierContractAmendment } from "./applySupplierContractAmendment";

const profile = {
  legalName: "Fictional Old Company", taxNumber: null, address: null,
  postalCode: null, website: null, email: "old@example.invalid", phone: null,
};
const supplier = { id: "fictional-supplier", updatedAt: new Date("2026-12-15T09:30:00Z"), ...profile };
const contract = {
  id: "fictional-contract", supplierId: supplier.id, title: "Contract",
  version: 1, updatedAt: new Date("2026-12-15T09:00:00Z"),
  originalFileName: "contract.pdf", documentUrl: "https://private.example.invalid/document.pdf", fileSize: 500,
};
const candidate = { candidateIndex: 4, value: "new@example.invalid", sourceLine: 7, attribution: "SUPPLIER_LABEL" };
const proposal = {
  field: "email", currentValue: profile.email, reason: "POSSIBLE_CORRECTION",
  candidates: [candidate],
};
const evidence = {
  ok: true, supplierId: supplier.id, supplierUpdatedAt: supplier.updatedAt, currentProfile: profile,
  sourceType: "SUPPLIER_CONTRACT", sourceRecordId: contract.id, sourceSupplierId: supplier.id,
  sourceReference: contract.originalFileName, sourceVersion: contract.version,
  sourceUpdatedAt: contract.updatedAt, sourceFingerprint: "a".repeat(64),
  extractionLimited: false, enrichment: { proposals: [proposal] },
};
const request = {
  supplierId: supplier.id, contractId: contract.id, fieldName: "email",
  expectedCurrentValue: profile.email, expectedSupplierUpdatedAt: supplier.updatedAt.toISOString(),
  sourceFingerprint: evidence.sourceFingerprint, sourceVersion: contract.version,
  sourceUpdatedAt: contract.updatedAt.toISOString(), candidateIndex: candidate.candidateIndex,
  expectedValue: candidate.value, approved: true, originalDocumentReviewed: true,
  independentEvidenceReviewed: true, verificationMethod: "DIRECT_SUPPLIER_CONFIRMATION",
  verificationReference: "Fictional supplier confirmation 123",
};
const actor = { role: "ADMIN", status: "ACTIVE" };
const tx = {
  $queryRaw: m.lock,
  user: { findUnique: m.txActor },
  supplierContract: { findFirst: m.txContract },
  supplier: { findUnique: m.supplier, updateMany: m.updateSupplier },
  supplierProfileAmendmentProposal: { create: m.createProposal, update: m.updateProposal },
  supplierProfileAmendmentEvent: { create: m.createEvent },
};

function apply(input: unknown = request) {
  return applySupplierContractAmendment("fictional-admin", input);
}

beforeEach(() => {
  vi.resetAllMocks();
  m.gate.mockReturnValue(true); // Only this unit-test mock allows execution.
  m.actor.mockResolvedValue(actor);
  m.txActor.mockResolvedValue(actor);
  m.contract.mockResolvedValue(contract);
  m.txContract.mockResolvedValue(contract);
  m.evidence.mockResolvedValue(evidence);
  m.supplier.mockResolvedValue(supplier);
  m.lock.mockResolvedValue([]);
  m.createProposal.mockImplementation(async ({ data }) => ({ ...data, id: "fictional-proposal" }));
  m.createEvent.mockResolvedValue({ id: "fictional-event" });
  m.updateSupplier.mockResolvedValue({ count: 1 });
  m.updateProposal.mockResolvedValue({ id: "fictional-proposal" });
  m.transaction.mockImplementation(async (callback) => {
    try { return await callback(tx); }
    catch (error) { m.rollback(); throw error; }
  });
});

describe("Supplier contract amendment write service (mock transaction only)", () => {
  it("honors the build lock before reading any data", async () => {
    m.gate.mockReturnValue(false);
    expect(await apply()).toMatchObject({ ok: false, code: "WRITE_RELEASE_LOCKED" });
    expect(m.actor).not.toHaveBeenCalled();
    expect(m.evidence).not.toHaveBeenCalled();
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it.each([
    { approved: false }, { originalDocumentReviewed: false },
    { independentEvidenceReviewed: false }, { fieldName: "paymentTerms" },
    { actorId: "spoofed-admin" }, { verificationReference: "" },
    { sourceFingerprint: "not-a-hash" },
  ])("rejects invalid or extra approval fields: %j", async patch => {
    expect(await apply({ ...request, ...patch })).toMatchObject({ ok: false, code: "INVALID_APPROVAL" });
    expect(m.actor).not.toHaveBeenCalled();
  });

  it("rejects non-admin before evidence reads", async () => {
    m.actor.mockResolvedValue({ role: "AGENT", status: "ACTIVE" });
    expect(await apply()).toMatchObject({ ok: false, code: "ADMIN_REQUIRED" });
    expect(m.evidence).not.toHaveBeenCalled();
  });

  it("rejects changed or mismatching evidence before a write transaction", async () => {
    m.evidence.mockResolvedValue({ ...evidence, sourceFingerprint: "b".repeat(64) });
    expect(await apply()).toMatchObject({ ok: false, code: "SOURCE_CHANGED" });
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it("rejects source belonging to a different supplier", async () => {
    m.evidence.mockResolvedValue({ ...evidence, sourceSupplierId: "other-supplier" });
    expect(await apply()).toMatchObject({ ok: false, code: "SOURCE_CHANGED" });
  });

  it("rejects limited extraction", async () => {
    m.evidence.mockResolvedValue({ ...evidence, extractionLimited: true });
    expect(await apply()).toMatchObject({ ok: false, code: "EXTRACTION_LIMITED" });
  });

  it("rejects conflicting candidates", async () => {
    m.evidence.mockResolvedValue({ ...evidence, enrichment: { proposals: [{ ...proposal, reason: "MULTIPLE_CANDIDATES" }] } });
    expect(await apply()).toMatchObject({ ok: false, code: "AMBIGUOUS_CANDIDATES" });
  });

  it("rejects an invented candidate value", async () => {
    expect(await apply({ ...request, expectedValue: "Invented Value" })).toMatchObject({ ok: false, code: "CANDIDATE_MISMATCH" });
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it("enforces field-specific independent verification", async () => {
    expect(await apply({ ...request, verificationMethod: "OFFICIAL_REGISTRY" })).toMatchObject({ ok: false, code: "VERIFICATION_METHOD_NOT_ALLOWED" });
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it("rejects outdated CRM snapshot before persistence", async () => {
    expect(await apply({ ...request, expectedCurrentValue: "Stale value" })).toMatchObject({ ok: false, code: "CRM_CHANGED" });
    expect(m.transaction).not.toHaveBeenCalled();
  });

  it("rechecks administrator status under lock", async () => {
    m.txActor.mockResolvedValue({ role: "ADMIN", status: "INACTIVE" });
    expect(await apply()).toMatchObject({ ok: false, code: "ADMIN_REQUIRED" });
    expect(m.createProposal).not.toHaveBeenCalled();
  });

  it("rechecks document metadata under lock", async () => {
    m.txContract.mockResolvedValue({ ...contract, documentUrl: "https://private.example.invalid/replaced.pdf" });
    expect(await apply()).toMatchObject({ ok: false, code: "SOURCE_CHANGED" });
    expect(m.createProposal).not.toHaveBeenCalled();
  });

  it("rejects a changed supplier timestamp under lock", async () => {
    m.supplier.mockResolvedValue({ ...supplier, updatedAt: new Date("2026-12-15T10:00:00Z") });
    expect(await apply()).toMatchObject({ ok: false, code: "CRM_CHANGED" });
    expect(m.createProposal).not.toHaveBeenCalled();
  });

  it.each(["legalName", "taxNumber", "address", "postalCode"])(
    "blocks legacy %s changes before database or evidence reads even with the gate enabled",
    async fieldName => {
      expect(await apply({ ...request, fieldName })).toMatchObject({ ok: false, code: "LEGAL_ENTITY_REVIEW_REQUIRED" });
      expect(m.actor).not.toHaveBeenCalled();
      expect(m.evidence).not.toHaveBeenCalled();
      expect(m.transaction).not.toHaveBeenCalled();
    },
  );

  it("updates only the approved field and writes matching ordered audit events", async () => {
    expect(await apply()).toMatchObject({ ok: true, proposalId: "fictional-proposal", eventId: "fictional-event", fieldName: "email" });
    expect(m.transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: "Serializable" }));
    expect(m.createProposal).toHaveBeenCalledWith({ data: expect.objectContaining({
      currentValue: profile.email, candidateValues: [candidate], status: "PENDING",
      supplierId: supplier.id, sourceContractId: contract.id, sourceFingerprint: evidence.sourceFingerprint,
      preparedById: "fictional-admin",
    }) });
    expect(m.updateSupplier).toHaveBeenCalledWith({
      where: { id: supplier.id, updatedAt: supplier.updatedAt, email: profile.email },
      data: { email: candidate.value, updatedAt: expect.any(Date) },
    });
    expect(m.createEvent).toHaveBeenNthCalledWith(1, { data: expect.objectContaining({
      eventType: "PROPOSED", previousStatus: null, newStatus: "PENDING",
      actorId: "fictional-admin", proposalId: "fictional-proposal",
    }) });
    expect(m.updateProposal).toHaveBeenCalledWith({
      where: { id: "fictional-proposal" }, data: expect.objectContaining({
        status: "APPLIED", approvedById: "fictional-admin", selectedValue: candidate.value,
        verificationStatus: "ADMIN_VERIFIED", sourceLine: candidate.sourceLine,
      }),
    });
    expect(m.createEvent).toHaveBeenNthCalledWith(2, { data: expect.objectContaining({
      eventType: "APPLIED", previousStatus: "PENDING", newStatus: "APPLIED",
      actorId: "fictional-admin", previousValue: profile.email, newValue: candidate.value,
      verificationMethod: "DIRECT_SUPPLIER_CONFIRMATION", verificationReference: request.verificationReference,
      sourceLine: candidate.sourceLine, sourceFingerprint: evidence.sourceFingerprint,
    }) });
    expect(m.createEvent.mock.invocationCallOrder[0]).toBeLessThan(m.updateSupplier.mock.invocationCallOrder[0]);
    expect(m.updateProposal.mock.invocationCallOrder[0]).toBeLessThan(m.createEvent.mock.invocationCallOrder[1]);
    expect(m.rollback).not.toHaveBeenCalled();
  });

  it("throws inside the transaction when compare-and-set fails", async () => {
    m.updateSupplier.mockResolvedValue({ count: 0 });
    expect(await apply()).toMatchObject({ ok: false, code: "CRM_CHANGED" });
    expect(m.rollback).toHaveBeenCalledOnce();
    expect(m.updateProposal).not.toHaveBeenCalled();
  });

  it("throws inside the transaction if the final audit event cannot be written", async () => {
    m.createEvent.mockResolvedValueOnce({ id: "proposed-event" }).mockRejectedValueOnce(new Error("Audit failed"));
    expect(await apply()).toMatchObject({ ok: false, code: "AMENDMENT_NOT_APPLIED" });
    expect(m.rollback).toHaveBeenCalledOnce();
  });

  it("does not automatically retry serializable conflicts", async () => {
    m.transaction.mockRejectedValue({ code: "P2034" });
    expect(await apply()).toMatchObject({ ok: false, code: "CONCURRENT_CHANGE_REVIEW_REQUIRED" });
    expect(m.transaction).toHaveBeenCalledOnce();
  });
});
