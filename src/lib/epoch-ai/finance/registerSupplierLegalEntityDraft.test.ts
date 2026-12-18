import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { legalEntityDraftInputSchema } from "./supplierLegalEntityDraft";
import { buildSupplierLegalEntityReview } from "./supplierLegalEntityReview";
import { compareSupplierInformation } from "./compareSupplierInformation";

const mocks = vi.hoisted(() => ({
  user: vi.fn(), contract: vi.fn(), txUser: vi.fn(), txContract: vi.fn(), txSupplier: vi.fn(),
  txQuery: vi.fn(), transaction: vi.fn(), prepare: vi.fn(), duplicates: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {
  user: { findUnique: mocks.user }, supplierContract: { findFirst: mocks.contract }, $transaction: mocks.transaction,
} }));
vi.mock("./supplierLegalEntityDraftService", () => ({
  prepareEvidence: mocks.prepare, resolveLegalEntityDraftDecision: mocks.duplicates,
}));
import { registerSupplierLegalEntityDraft } from "./registerSupplierLegalEntityDraft";

const url = "postgresql://mock:mock@ep-lively-glade-aiw7trwk.c-4.us-east-1.aws.neon.tech/mockdb?sslmode=require";
const source = {
  supplierId: "cmtgzphzg0000c1ngzikg8q9j", contractId: "cmu5a9iva0001c17wcto4oump",
  sourceReference: "H05 AE 114.pdf", sourceVersion: 1, sourceFingerprint: "a".repeat(64),
  supplierUpdatedAt: "2026-12-16T00:00:00.000Z", sourceUpdatedAt: "2026-12-16T00:00:00.000Z",
};
const legalName = "Vasco Filipe Perfeiro - Empreendimentos Turisticos e Hoteleiro, LDA";
const review = buildSupplierLegalEntityReview(compareSupplierInformation([
  { field: "legalName", value: legalName, sourceLine: 28, attribution: "UNASSIGNED" },
  { field: "taxNumber", value: "PT 503 173 991", sourceLine: 28, attribution: "UNASSIGNED" },
  { field: "address", value: "Rua Cónego Formigão, 12", sourceLine: 29, attribution: "UNASSIGNED" },
  { field: "postalCode", value: "2495-417", sourceLine: 29, attribution: "UNASSIGNED" },
], {}).comparisons, { suggestedKind: "INVOICE", classificationStatus: "CANDIDATE" });
const input = legalEntityDraftInputSchema.parse({ source, role: "INVOICING", jurisdictionCode: "PT",
  legalName: { candidateIndex: 0, expectedValue: legalName },
  vat: { candidateIndex: 1, expectedValue: "PT 503 173 991" },
  invoiceAddress: { candidateIndex: 2, expectedValue: "Rua Cónego Formigão, 12" },
  invoicePostalCode: { candidateIndex: 3, expectedValue: "2495-417" },
  originalDocumentReviewed: true, sameEntityEvidenceReviewed: true,
});
const approval = { input, approved: true, approval: { decision: "CREATE" } };
const actor = { role: "ADMIN", status: "ACTIVE" };
const contract = {
  id: source.contractId, supplierId: source.supplierId, title: "Invoice", version: 1,
  updatedAt: new Date(source.sourceUpdatedAt), originalFileName: source.sourceReference,
  documentUrl: "https://private.example.invalid/test.pdf", fileSize: 1000,
  storedFileName: "private.pdf", mimeType: "application/pdf", status: "ACTIVE", replacedAt: null,
};
const evidence = { ok: true, source, review, extractionLimited: false };
const tx = { $queryRaw: mocks.txQuery, user: { findUnique: mocks.txUser },
  supplierContract: { findFirst: mocks.txContract }, supplier: { findUnique: mocks.txSupplier } };
const insertCalls = () => mocks.txQuery.mock.calls.filter(([sql]) => sql.join("?").includes("INSERT INTO"));
function stubQuery(sql: TemplateStringsArray, ...values: string[]) {
  const query = sql.join("?");
  if (query.includes('INSERT INTO "SupplierLegalEntityAuditEvent"')) {
    return Promise.resolve((query.includes("\n          (") ? [values[0], values[7], values[15]] : [values[0]]).map(id => ({ id })));
  }
  if (query.includes("INSERT INTO")) return Promise.resolve([{ id: values[0], status: "DRAFT" }]);
  return Promise.resolve([{ id: values[0] }]);
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_RELEASE", "");
  vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_PILOT", "APPROVED-1L-HOTEL-REGINA");
  vi.stubEnv("DATABASE_URL", url); vi.stubEnv("DIRECT_URL", url);
  mocks.user.mockResolvedValue(actor); mocks.contract.mockResolvedValue(contract);
  mocks.txUser.mockResolvedValue(actor); mocks.txContract.mockResolvedValue(contract);
  mocks.txSupplier.mockResolvedValue({ id: source.supplierId, updatedAt: new Date(source.supplierUpdatedAt) });
  mocks.prepare.mockResolvedValue(evidence); mocks.duplicates.mockResolvedValue({ decision: "CREATE", reason: "NO_MATCH", existing: null, duplicates: [], truncated: false });
  mocks.transaction.mockImplementation(async fn => fn(tx));
  mocks.txQuery.mockImplementation(stubQuery);
});
afterEach(() => vi.unstubAllEnvs());

describe("Controlled transactional legal entity pilot", () => {
  it("fails closed before reads when the release is locked", async () => {
    vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_PILOT", "");
    expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ ok: false, code: "WRITE_RELEASE_LOCKED" });
    expect(mocks.user).not.toHaveBeenCalled(); expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("rejects unapproved, malformed, unauthorized-scope requests before reads", async () => {
    expect(await registerSupplierLegalEntityDraft("admin", { ...approval, approved: false })).toMatchObject({ code: "INVALID_APPROVAL" });
    expect(await registerSupplierLegalEntityDraft("admin", { ...approval, actorId: "other" })).toMatchObject({ code: "INVALID_APPROVAL" });
    expect(await registerSupplierLegalEntityDraft("admin", { ...approval, input: { ...input, source: { ...source, supplierId: "other" } } })).toMatchObject({ code: "PILOT_SCOPE_REQUIRED" });
    expect(mocks.user).not.toHaveBeenCalled();
  });
  it("requires current active Admin before evidence retrieval", async () => {
    mocks.user.mockResolvedValue({ ...actor, status: "SUSPENDED" });
    expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ code: "ADMIN_REQUIRED" });
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("rejects replaced source and stale initial metadata", async () => {
    mocks.contract.mockResolvedValueOnce({ ...contract, status: "REPLACED" }).mockResolvedValueOnce({ ...contract, version: 2 });
    for (let i = 0; i < 2; i++) expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ code: "SOURCE_CHANGED" });
    expect(mocks.prepare).not.toHaveBeenCalled();
  });
  it("rechecks actual original fingerprint, extraction limits and candidate selection", async () => {
    mocks.prepare.mockResolvedValueOnce({ ...evidence, source: { ...source, sourceFingerprint: "b".repeat(64) } })
      .mockResolvedValueOnce({ ...evidence, extractionLimited: true });
    expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ code: "SOURCE_CHANGED" });
    expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ code: "EXTRACTION_LIMITED" });
    expect(await registerSupplierLegalEntityDraft("admin", { ...approval, input: { ...input, legalName: { ...input.legalName, expectedValue: "Other Lda" } } })).toMatchObject({ code: "CANDIDATE_MISMATCH" });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("rejects an incomplete but otherwise valid pilot selection", async () => {
    expect(await registerSupplierLegalEntityDraft("admin", { ...approval, input: { ...input, invoiceAddress: null, invoicePostalCode: null } })).toMatchObject({ code: "PILOT_SCOPE_REQUIRED" });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("rechecks Admin inside the transaction", async () => {
    mocks.txUser.mockResolvedValue({ role: "AGENT", status: "ACTIVE" });
    expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ code: "ADMIN_REQUIRED" });
    expect(insertCalls()).toHaveLength(0);
  });
  it("checks locked metadata including the exact private file reference", async () => {
    mocks.txContract.mockResolvedValue({ ...contract, documentUrl: "https://private.example.invalid/different.pdf" });
    expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ code: "SOURCE_CHANGED" });
    expect(insertCalls()).toHaveLength(0);
  });
  it("rechecks supplier snapshot after locks", async () => {
    mocks.txSupplier.mockResolvedValue({ id: source.supplierId, updatedAt: new Date("2026-12-16T01:00:00Z") });
    expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ code: "CRM_CHANGED" });
    expect(insertCalls()).toHaveLength(0);
  });
  it("blocks duplicates and truncated checks inside the transaction", async () => {
    mocks.duplicates.mockResolvedValueOnce({ decision: "ALREADY_LINKED", duplicates: [{ kind: "VAT_MATCH" }], truncated: false })
      .mockResolvedValueOnce({ decision: "CONFLICT", duplicates: [], truncated: true });
    for (let i = 0; i < 2; i++) expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ code: "DUPLICATE_REVIEW_REQUIRED" });
    expect(insertCalls()).toHaveLength(0);
  });
  it("inserts only three draft records and three audit events in one serializable transaction", async () => {
    const result = await registerSupplierLegalEntityDraft("admin", approval);
    expect(result).toMatchObject({ ok: true, verified: false, writeEnabled: false, draft: { role: "INVOICING", status: "DRAFT" } });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.transaction.mock.calls[0][1]).toMatchObject({ isolationLevel: "Serializable" });
    expect(mocks.duplicates).toHaveBeenCalledWith(tx, source, expect.objectContaining({ normalizedNumber: "503173991" }));
    const inserts = insertCalls();
    expect(inserts).toHaveLength(4);
    const sql = inserts.map(([parts]) => parts.join("?")).join("\n");
    for (const table of ["SupplierLegalEntity", "SupplierLegalEntityTaxRegistration", "SupplierLegalEntityRoleAssignment", "SupplierLegalEntityAuditEvent"]) expect(sql).toContain('INSERT INTO "' + table + '"');
    expect(sql).not.toMatch(/\bUPDATE\b|\bDELETE\b|\bALTER\b|\bDROP\b/);
    expect(sql).not.toContain(legalName);
    expect(sql).not.toContain("503173991");
    expect(inserts[0]).toContain(legalName);
    expect(inserts[1]).toContain("503173991");
    expect(inserts[2]).toContain(source.supplierId);
    const audit = inserts[3].slice(1);
    expect(audit.filter(v => v === source.sourceFingerprint)).toHaveLength(3);
    expect(audit.filter(v => v === source.contractId)).toHaveLength(3);
    const snapshots = audit.filter(v => typeof v === "string" && v.startsWith("{")).map(v => JSON.parse(v));
    expect(snapshots).toHaveLength(3);
    expect(snapshots.every(v => v.status === "DRAFT" && v.verificationPerformed === false && v.explicitlyApprovedDraft === true)).toBe(true);
    expect(JSON.stringify(result)).not.toContain(contract.documentUrl);
  });
  it("rejects audit readback mismatch rather than reporting a committed result", async () => {
    mocks.txQuery.mockImplementation((sql, ...args) => sql.join("?").includes('INSERT INTO "SupplierLegalEntityAuditEvent"')
      ? Promise.resolve([]) : stubQuery(sql, ...args));
    expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ code: "WRITE_VERIFICATION_FAILED" });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });
  it("fails closed on insert uniqueness/serialization conflicts and never retries", async () => {
    mocks.transaction.mockRejectedValueOnce({ code: "P2010", meta: { code: "23505" } })
      .mockRejectedValueOnce({ code: "P2034" });
    expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ code: "DUPLICATE_REVIEW_REQUIRED" });
    expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ code: "CONCURRENT_CHANGE" });
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
  });
  it("reports unknown commit outcome, hides connection details and never retries", async () => {
    mocks.transaction.mockRejectedValue(new Error("private-secret"));
    const result = await registerSupplierLegalEntityDraft("admin", approval);
    expect(result).toMatchObject({ code: "SAVE_OUTCOME_UNKNOWN" });
    expect(JSON.stringify(result)).not.toContain("private-secret");
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });
});

describe("General relationship linking and approved registration", () => {
  const match = {
    legalEntityId: "existing-entity", taxRegistrationId: "existing-tax", entityStatus: "VERIFIED",
    taxStatus: "VERIFIED", entityUpdatedAt: source.sourceUpdatedAt, taxUpdatedAt: source.sourceUpdatedAt,
    legalName, invoiceAddress: "Rua Cónego Formigão, 12", invoicePostalCode: "2495-417", roleAssignmentId: null, roleStatus: null,
  };
  const link = { ...approval, approval: { decision: "LINK", legalEntityId: match.legalEntityId,
    taxRegistrationId: match.taxRegistrationId, entityUpdatedAt: match.entityUpdatedAt, taxUpdatedAt: match.taxUpdatedAt } };
  const outcome = { decision: "LINK", reason: "EXACT_VAT_AND_NAME", existing: match, duplicates: [{ kind: "VAT_MATCH", id: match.legalEntityId }], truncated: false };
  function general() {
    vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_PILOT", "");
    vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_RELEASE", "APPROVED-1N");
  }
  it("links only a new draft role and one creation audit without modifying the existing entity or tax", async () => {
    general(); mocks.duplicates.mockResolvedValue(outcome);
    const result = await registerSupplierLegalEntityDraft("admin", link);
    expect(result).toMatchObject({ ok: true, decision: "LINK", legalEntityId: match.legalEntityId, taxRegistrationId: match.taxRegistrationId, entityStatus: "VERIFIED", taxStatus: "VERIFIED", verified: false });
    const inserts = insertCalls();
    expect(inserts).toHaveLength(2);
    expect(inserts[0][0].join("?")).toContain('INSERT INTO "SupplierLegalEntityRoleAssignment"');
    expect(inserts[1][0].join("?")).toContain('INSERT INTO "SupplierLegalEntityAuditEvent"');
    expect(inserts[0]).toContain("INVOICING");
    expect(inserts[0]).toContain(match.legalEntityId);
    expect(inserts[1].slice(1).some(v => typeof v === "string" && v.startsWith("{") && JSON.parse(v).linkedExistingEntity === true)).toBe(true);
  });
  it("requires general release for linking and never turns a create approval into a link", async () => {
    mocks.duplicates.mockResolvedValue(outcome);
    expect(await registerSupplierLegalEntityDraft("admin", link)).toMatchObject({ code: "PILOT_SCOPE_REQUIRED" });
    expect(mocks.transaction).not.toHaveBeenCalled();
    general();
    expect(await registerSupplierLegalEntityDraft("admin", approval)).toMatchObject({ code: "DUPLICATE_REVIEW_REQUIRED" });
    expect(insertCalls()).toHaveLength(0);
  });
  it("rejects a changed existing identity snapshot or different selected entity", async () => {
    general(); mocks.duplicates.mockResolvedValue(outcome);
    expect(await registerSupplierLegalEntityDraft("admin", { ...link, approval: { ...link.approval, entityUpdatedAt: "2026-12-16T01:00:00.000Z" } })).toMatchObject({ code: "EXISTING_IDENTITY_CHANGED" });
    expect(await registerSupplierLegalEntityDraft("admin", { ...link, approval: { ...link.approval, legalEntityId: "wrong-entity" } })).toMatchObject({ code: "EXISTING_IDENTITY_CHANGED" });
    expect(insertCalls()).toHaveLength(0);
  });
  it("blocks a relationship created since preview", async () => {
    general(); mocks.duplicates.mockResolvedValue({ ...outcome, decision: "ALREADY_LINKED", existing: { ...match, roleAssignmentId: "role", roleStatus: "DRAFT" } });
    expect(await registerSupplierLegalEntityDraft("admin", link)).toMatchObject({ code: "DUPLICATE_REVIEW_REQUIRED" });
    expect(insertCalls()).toHaveLength(0);
  });
  it("permits general contracting-role creation only from the corresponding reviewed evidence", async () => {
    general(); const contractInput = { ...input, role: "CONTRACTING", invoiceAddress: null, invoicePostalCode: null };
    mocks.prepare.mockResolvedValue({ ...evidence, review: { ...review, suggestedRole: "CONTRACTING" } });
    const result = await registerSupplierLegalEntityDraft("admin", { ...approval, input: contractInput });
    expect(result).toMatchObject({ ok: true, decision: "CREATE", draft: { role: "CONTRACTING", invoiceAddress: null } });
    expect(insertCalls()[2]).toContain("CONTRACTING");
  });
});
