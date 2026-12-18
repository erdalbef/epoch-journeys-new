import { describe, expect, it } from "vitest";
import { deriveLegalEntityDraft, legalEntityDraftInputSchema, legalEntityDraftRequestSchema, normalizeDraftVat } from "./supplierLegalEntityDraft";
import { buildSupplierLegalEntityReview } from "./supplierLegalEntityReview";
import { compareSupplierInformation } from "./compareSupplierInformation";

const source = { supplierId: "hotel", contractId: "doc", supplierUpdatedAt: "2026-12-16T00:00:00.000Z",
  sourceUpdatedAt: "2026-12-16T00:00:00.000Z", sourceVersion: 1, sourceReference: "fictional.pdf", sourceFingerprint: "a".repeat(64) };
const review = buildSupplierLegalEntityReview(compareSupplierInformation([
  { field: "legalName", value: "Example Hospitality Lda", sourceLine: 28, attribution: "UNASSIGNED" },
  { field: "taxNumber", value: "PT 123 456 789", sourceLine: 28, attribution: "UNASSIGNED" },
  { field: "address", value: "Rua Exemplo, 12", sourceLine: 29, attribution: "UNASSIGNED" },
  { field: "postalCode", value: "2495-417", sourceLine: 29, attribution: "UNASSIGNED" },
], {}).comparisons, { suggestedKind: "INVOICE", classificationStatus: "CANDIDATE" });
const input = legalEntityDraftInputSchema.parse({
  source, role: "INVOICING", jurisdictionCode: "PT",
  legalName: { candidateIndex: 0, expectedValue: "Example Hospitality Lda" },
  vat: { candidateIndex: 1, expectedValue: "PT 123 456 789" },
  invoiceAddress: { candidateIndex: 2, expectedValue: "Rua Exemplo, 12" },
  invoicePostalCode: { candidateIndex: 3, expectedValue: "2495-417" },
  originalDocumentReviewed: true, sameEntityEvidenceReviewed: true,
});

describe("Legal entity draft evidence", () => {
  it("normalizes a matching VAT prefix and punctuation without verifying authenticity", () => {
    expect(normalizeDraftVat("PT 123.456-789", "PT")).toBe("123456789");
    expect(normalizeDraftVat("123456789", "PT")).toBe("123456789");
  });
  it("rejects mismatched prefix, malformed VAT and controls", () => {
    for (const value of ["ES123456789", "PT123", "PT123456\n", "PT123/456", "PTABCDEFG"]) {
      expect(normalizeDraftVat(value, "PT")).toBeNull();
    }
  });
  it("derives the selected invoice identity separately from existing supplier profile", () => {
    expect(deriveLegalEntityDraft(input, source, review)).toMatchObject({ ok: true, draft: {
      legalName: "Example Hospitality Lda", taxNumber: "PT 123 456 789", normalizedNumber: "123456789",
      status: "DRAFT", role: "INVOICING", invoiceAddress: "Rua Exemplo, 12", invoicePostalCode: "2495-417",
    } });
  });
  it("rejects every changed source snapshot field", () => {
    for (const altered of [{ sourceFingerprint: "b".repeat(64) }, { sourceVersion: 2 }, { supplierId: "other" },
      { sourceUpdatedAt: "2026-12-16T01:00:00.000Z" }, { supplierUpdatedAt: "2026-12-16T01:00:00.000Z" },
      { sourceReference: "other.pdf" }, { contractId: "other" }]) {
      expect(deriveLegalEntityDraft(input, { ...source, ...altered }, review)).toMatchObject({ ok: false, code: "SOURCE_CHANGED" });
    }
  });
  it("rejects a role not supported by the classification", () => {
    expect(deriveLegalEntityDraft({ ...input, role: "CONTRACTING" }, source, review)).toMatchObject({ ok: false });
    expect(deriveLegalEntityDraft(input, source, { ...review, suggestedRole: null })).toMatchObject({ ok: false });
  });
  it("rejects mismatched and fabricated candidates", () => {
    expect(deriveLegalEntityDraft({ ...input, legalName: { candidateIndex: 0, expectedValue: "Other" } }, source, review)).toMatchObject({ ok: false, code: "CANDIDATE_MISMATCH" });
    expect(deriveLegalEntityDraft({ ...input, vat: input.legalName }, source, review)).toMatchObject({ ok: false, code: "CANDIDATE_MISMATCH" });
  });
  it("requires address before postal code and excludes invoice address from contracting", () => {
    expect(deriveLegalEntityDraft({ ...input, invoiceAddress: null }, source, review)).toMatchObject({ ok: false, code: "ADDRESS_ROLE_MISMATCH" });
    expect(deriveLegalEntityDraft({ ...input, role: "CONTRACTING" }, source, { ...review, suggestedRole: "CONTRACTING" })).toMatchObject({ ok: false, code: "ADDRESS_ROLE_MISMATCH" });
  });
  it("requires both explicit review confirmations", () => {
    for (const missing of [{ originalDocumentReviewed: false }, { sameEntityEvidenceReviewed: false }]) {
      expect(legalEntityDraftInputSchema.safeParse({ ...input, ...missing }).success).toBe(false);
    }
  });
  it("permits only explicitly approved draft registration, rejects payment role and verified status", () => {
    expect(legalEntityDraftInputSchema.safeParse({ ...input, role: "PAYMENT_BENEFICIARY" }).success).toBe(false);
    expect(legalEntityDraftRequestSchema.safeParse({ action: "REGISTER", input, approved: true, approval: { decision: "CREATE" } }).success).toBe(true);
    expect(legalEntityDraftRequestSchema.safeParse({ action: "REGISTER", input, approved: false, approval: { decision: "CREATE" } }).success).toBe(false);
    expect(legalEntityDraftRequestSchema.safeParse({ action: "VERIFY", input, approved: true }).success).toBe(false);
    expect(legalEntityDraftInputSchema.safeParse({ ...input, status: "VERIFIED" }).success).toBe(false);
  });
});
