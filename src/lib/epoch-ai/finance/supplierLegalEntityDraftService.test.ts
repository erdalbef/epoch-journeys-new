import { beforeEach, describe, expect, it, vi } from "vitest";
import { legalEntityDraftInputSchema } from "./supplierLegalEntityDraft";
const mocks = vi.hoisted(() => ({ evidence: vi.fn(), query: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { $queryRaw: mocks.query } }));
vi.mock("./loadSupplierContractAmendmentEvidence", () => ({ loadSupplierContractAmendmentEvidence: mocks.evidence }));
import { checkSupplierLegalEntityDraft, prepareSupplierLegalEntityDraft } from "./supplierLegalEntityDraftService";

const source = { supplierId: "hotel", contractId: "doc", supplierUpdatedAt: "2026-12-16T00:00:00.000Z",
  sourceUpdatedAt: "2026-12-16T00:00:00.000Z", sourceVersion: 1, sourceReference: "fictional.pdf", sourceFingerprint: "a".repeat(64) };
const candidates = [
  { field: "legalName", value: "Example Lda", sourceLine: 28, candidateIndex: 0, attribution: "UNASSIGNED" },
  { field: "taxNumber", value: "PT 123 456 789", sourceLine: 28, candidateIndex: 1, attribution: "UNASSIGNED" },
];
const evidence = { ok: true, supplierId: "hotel", sourceSupplierId: "hotel", sourceRecordId: "doc", sourceType: "SUPPLIER_CONTRACT",
  supplierUpdatedAt: new Date(source.supplierUpdatedAt), sourceUpdatedAt: new Date(source.sourceUpdatedAt),
  sourceVersion: 1, sourceReference: "fictional.pdf", sourceFingerprint: source.sourceFingerprint,
  legalEntityReview: { suggestedRole: "INVOICING", candidates }, extractionLimited: false, documentUrl: "private-url" };
const input = legalEntityDraftInputSchema.parse({ source, role: "INVOICING", jurisdictionCode: "PT",
  legalName: { candidateIndex: 0, expectedValue: "Example Lda" }, vat: { candidateIndex: 1, expectedValue: "PT 123 456 789" },
  invoiceAddress: null, invoicePostalCode: null, originalDocumentReviewed: true, sameEntityEvidenceReviewed: true });
beforeEach(() => { vi.resetAllMocks(); mocks.evidence.mockResolvedValue(evidence); mocks.query.mockResolvedValue([]); });

describe("Read-only legal entity draft service", () => {
  it("prepares source-bound evidence without querying identity tables or exposing file URL", async () => {
    const result = await prepareSupplierLegalEntityDraft("hotel", "doc");
    expect(result).toMatchObject({ ok: true, source, candidates, writeEnabled: false, verified: false });
    expect(JSON.stringify(result)).not.toContain("private-url");
    expect(mocks.query).not.toHaveBeenCalled();
  });
  it("checks exact VAT/name/legacy matches via one parameterized SELECT", async () => {
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ ok: true, duplicates: [], eligibleForDraft: true, verified: false, writeEnabled: false });
    expect(mocks.query).toHaveBeenCalledTimes(1);
    const [parts, ...parameters] = mocks.query.mock.calls[0];
    const sql = parts.join("?");
    expect(sql).toContain('"SupplierLegalEntityTaxRegistration"');
    expect(sql).toContain('"SupplierLegalEntity"');
    expect(sql).toContain('"Supplier"');
    expect(sql).not.toContain("123456789");
    expect(parameters).toContain("123456789");
    expect(parameters).toContain("PT123456789");
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE)\b/i);
  });
  it("blocks a VAT match even when the existing identity is a draft", async () => {
    mocks.query.mockResolvedValue([{ kind: "VAT_MATCH", id: "entity", name: "Existing Lda", status: "DRAFT" }]);
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ ok: true, eligibleForDraft: false, writeEnabled: false });
  });
  it("blocks legacy supplier and legal name matches", async () => {
    mocks.query.mockResolvedValue([{ kind: "NAME_MATCH", id: "entity", name: "Example Lda", status: "VERIFIED" },
      { kind: "LEGACY_TAX_MATCH", id: "supplier", name: "Hotel", status: "LEGACY_SUPPLIER" }]);
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ ok: true, eligibleForDraft: false });
  });
  it("fails closed for stale source and cross-supplier evidence", async () => {
    mocks.evidence.mockResolvedValueOnce({ ...evidence, sourceVersion: 2 }).mockResolvedValueOnce({ ...evidence, sourceSupplierId: "other" });
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ ok: false, code: "SOURCE_CHANGED" });
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ ok: false, code: "SOURCE_CHANGED" });
    expect(mocks.query).not.toHaveBeenCalled();
  });
  it("fails closed for limited extraction", async () => {
    mocks.evidence.mockResolvedValue({ ...evidence, extractionLimited: true });
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ ok: false, code: "EXTRACTION_LIMITED" });
    expect(mocks.query).not.toHaveBeenCalled();
  });
  it("marks an excessive match set as truncated and ineligible", async () => {
    mocks.query.mockResolvedValue(Array.from({ length: 11 }, (_, i) => ({ kind: "NAME_MATCH", id: "entity-" + i, name: "Example Lda", status: "DRAFT" })));
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ ok: true, truncated: true, eligibleForDraft: false });
  });
  it("rejects malformed duplicate response", async () => {
    mocks.query.mockResolvedValue([{ kind: "ALIEN", id: "entity", name: "Example Lda", status: "DRAFT" }]);
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ ok: false, code: "INVALID_DUPLICATE_RESPONSE" });
  });
});

describe("Stage 1L approved pilot availability", () => {
  it("enables only the exact scoped nonduplicate draft in an approved local session, then locks on duplicate", async () => {
    const url = "postgresql://mock:mock@ep-lively-glade-aiw7trwk.c-4.us-east-1.aws.neon.tech/mockdb?sslmode=require";
    const pilotSource = { ...source, supplierId: "cmtgzphzg0000c1ngzikg8q9j",
      contractId: "cmu5a9iva0001c17wcto4oump", sourceReference: "H05 AE 114.pdf" };
    const pilotCandidates = [
      { ...candidates[0], value: "Vasco Filipe Perfeiro - Empreendimentos Turisticos e Hoteleiro, LDA" },
      { ...candidates[1], value: "PT 503 173 991" },
      { field: "address", value: "Rua Cónego Formigão, 12", sourceLine: 29, candidateIndex: 2, attribution: "UNASSIGNED" },
      { field: "postalCode", value: "2495-417", sourceLine: 29, candidateIndex: 3, attribution: "UNASSIGNED" },
    ];
    const pilot = legalEntityDraftInputSchema.parse({ ...input, source: pilotSource,
      legalName: { candidateIndex: 0, expectedValue: pilotCandidates[0].value },
      vat: { candidateIndex: 1, expectedValue: pilotCandidates[1].value },
      invoiceAddress: { candidateIndex: 2, expectedValue: pilotCandidates[2].value },
      invoicePostalCode: { candidateIndex: 3, expectedValue: pilotCandidates[3].value },
    });
    mocks.evidence.mockResolvedValue({ ...evidence, supplierId: pilotSource.supplierId,
      sourceSupplierId: pilotSource.supplierId, sourceRecordId: pilotSource.contractId,
      sourceReference: pilotSource.sourceReference, legalEntityReview: { suggestedRole: "INVOICING", candidates: pilotCandidates } });
    try {
      vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("DATABASE_URL", url); vi.stubEnv("DIRECT_URL", url);
      vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_PILOT", "APPROVED-1L-HOTEL-REGINA");
      expect(await prepareSupplierLegalEntityDraft(pilotSource.supplierId, pilotSource.contractId)).toMatchObject({ ok: true, writeEnabled: true });
      expect(await checkSupplierLegalEntityDraft(pilot)).toMatchObject({ ok: true, writeEnabled: true, eligibleForDraft: true });
      expect(await checkSupplierLegalEntityDraft({ ...pilot, invoiceAddress: null, invoicePostalCode: null })).toMatchObject({ ok: true, writeEnabled: false });
      mocks.query.mockResolvedValue([{ kind: "VAT_MATCH", id: "entity", name: "Existing Lda", status: "DRAFT" }]);
      expect(await checkSupplierLegalEntityDraft(pilot)).toMatchObject({ ok: true, writeEnabled: false, eligibleForDraft: false });
    } finally { vi.unstubAllEnvs(); }
  });
});

describe("General duplicate intelligence", () => {
  const match = { legalEntityId: "entity", legalName: "Example Lda", entityStatus: "DRAFT",
    taxRegistrationId: "tax", taxStatus: "DRAFT", entityUpdatedAt: new Date(source.sourceUpdatedAt),
    taxUpdatedAt: new Date(source.sourceUpdatedAt), invoiceAddress: null, invoicePostalCode: null,
    roleAssignmentId: null, roleStatus: null };
  const vatMatch = { kind: "VAT_MATCH", id: "entity", name: "Example Lda", status: "DRAFT" };
  const setMatches = (row: object = match) => mocks.query.mockResolvedValueOnce([vatMatch]).mockResolvedValueOnce([row]);
  it("offers creation without a duplicate and general release remains off by default", async () => {
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ ok: true, decision: "CREATE", writeEnabled: false, existing: null });
  });
  it("offers a link only for an exact VAT and name with no existing role", async () => {
    setMatches();
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ ok: true, decision: "LINK", reason: "EXACT_VAT_AND_NAME", eligibleForDraft: true, writeEnabled: false,
      existing: { legalEntityId: "entity", taxRegistrationId: "tax", roleAssignmentId: null } });
    expect(mocks.query.mock.calls[1]).toContain(source.supplierId);
    expect(mocks.query.mock.calls[1]).toContain("INVOICING");
  });
  it("returns already linked rather than creating a duplicate or role", async () => {
    setMatches({ ...match, roleAssignmentId: "role", roleStatus: "DRAFT" });
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ ok: true, decision: "ALREADY_LINKED", reason: "ROLE_EXISTS", eligibleForDraft: false, writeEnabled: false });
  });
  it("blocks retired tax, entity and prior relationship", async () => {
    for (const patch of [{ taxStatus: "RETIRED" }, { entityStatus: "RETIRED" }, { roleAssignmentId: "role", roleStatus: "RETIRED" }]) {
      setMatches({ ...match, ...patch });
      expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ ok: true, decision: "CONFLICT", reason: "RETIRED_RECORD", writeEnabled: false });
    }
  });
  it("blocks conflicting name, additional legacy match or name-only match", async () => {
    setMatches({ ...match, legalName: "Another Entity Lda" });
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ decision: "CONFLICT", reason: "IDENTITY_CONFLICT" });
    mocks.query.mockResolvedValueOnce([vatMatch, { kind: "LEGACY_TAX_MATCH", id: "legacy", name: "Hotel", status: "LEGACY_SUPPLIER" }]);
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ decision: "CONFLICT" });
    mocks.query.mockResolvedValueOnce([{ ...vatMatch, kind: "NAME_MATCH" }]);
    expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ decision: "CONFLICT" });
  });
  it("does not silently change a selected invoice address on a matched entity", async () => {
    const selected = { candidateIndex: 2, expectedValue: "Rue Example 12" };
    mocks.evidence.mockResolvedValue({ ...evidence, legalEntityReview: { ...evidence.legalEntityReview,
      candidates: [...candidates, { field: "address", value: selected.expectedValue, sourceLine: 29, candidateIndex: 2, attribution: "UNASSIGNED" }] } });
    setMatches({ ...match, invoiceAddress: "Different address" });
    expect(await checkSupplierLegalEntityDraft({ ...input, invoiceAddress: selected })).toMatchObject({ decision: "CONFLICT", reason: "ADDRESS_CONFLICT" });
  });
  it("enables the eligible general link only within the approved session", async () => {
    const url = "postgresql://mock:mock@ep-lively-glade-aiw7trwk.c-4.us-east-1.aws.neon.tech/mockdb?sslmode=require";
    try {
      vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("DATABASE_URL", url); vi.stubEnv("DIRECT_URL", url);
      vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_RELEASE", "APPROVED-1N");
      setMatches();
      expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ decision: "LINK", writeEnabled: true });
      setMatches({ ...match, roleAssignmentId: "role", roleStatus: "DRAFT" });
      expect(await checkSupplierLegalEntityDraft(input)).toMatchObject({ decision: "ALREADY_LINKED", writeEnabled: false });
    } finally { vi.unstubAllEnvs(); }
  });
});
