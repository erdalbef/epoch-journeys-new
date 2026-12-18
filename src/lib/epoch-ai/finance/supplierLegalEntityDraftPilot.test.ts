import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { permittedPilotDraft, permittedPilotSource, supplierLegalEntityDraftPilotEnabled } from "./supplierLegalEntityDraftPilot";
import type { LegalEntityDraft, LegalEntitySource } from "./supplierLegalEntityDraft";
const url = "postgresql://mock:mock@ep-lively-glade-aiw7trwk.c-4.us-east-1.aws.neon.tech/mockdb?sslmode=require";
const source: LegalEntitySource = {
  supplierId: "cmtgzphzg0000c1ngzikg8q9j", contractId: "cmu5a9iva0001c17wcto4oump",
  sourceReference: "H05 AE 114.pdf", sourceVersion: 1, sourceFingerprint: "a".repeat(64),
  supplierUpdatedAt: "2026-12-16T00:00:00.000Z", sourceUpdatedAt: "2026-12-16T00:00:00.000Z",
};
const draft: LegalEntityDraft = {
  legalName: "Vasco Filipe Perfeiro - Empreendimentos Turisticos e Hoteleiro, LDA",
  jurisdictionCode: "PT", taxKind: "VAT", taxNumber: "PT 503 173 991", normalizedNumber: "503173991",
  role: "INVOICING", status: "DRAFT", invoiceAddress: "Rua Cónego Formigão, 12", invoicePostalCode: "2495-417",
};
beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("DATABASE_URL", url.replace("aiw7trwk.", "aiw7trwk-pooler."));
  vi.stubEnv("DIRECT_URL", url);
  vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_PILOT", "APPROVED-1L-HOTEL-REGINA");
});
afterEach(() => vi.unstubAllEnvs());
describe("Local, source-scoped legal entity draft pilot", () => {
  it("requires the exact affirmative session flag and approved host", () => {
    expect(supplierLegalEntityDraftPilotEnabled()).toBe(true);
    vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_PILOT", "");
    expect(supplierLegalEntityDraftPilotEnabled()).toBe(false);
  });
  it("cannot be enabled in production or test builds", () => {
    for (const env of ["production", "test"]) {
      vi.stubEnv("NODE_ENV", env);
      expect(supplierLegalEntityDraftPilotEnabled()).toBe(false);
    }
  });
  it("rejects other hosts, pooler direct URL, other database, insecure or redirecting connection parameters", () => {
    for (const invalid of [
      url.replace("ep-lively-glade-aiw7trwk", "other"),
      url.replace("aiw7trwk.", "aiw7trwk-pooler."),
      url.replace("/mockdb?", "/other?"),
      url.replace("sslmode=require", "sslmode=disable"),
      url + "&host=example.invalid",
      url + "&sslmode=disable",
      url + "&schema=other",
    ]) {
      vi.stubEnv("DIRECT_URL", invalid);
      expect(supplierLegalEntityDraftPilotEnabled()).toBe(false);
    }
  });
  it("allows only the previously reviewed source and selected invoicing identity", () => {
    expect(permittedPilotSource(source)).toBe(true);
    expect(permittedPilotDraft(source, draft)).toBe(true);
    expect(permittedPilotDraft(source, { ...draft, legalName: draft.legalName.replace("Turisticos", "Turísticos") })).toBe(true);
    for (const patch of [{ supplierId: "other" }, { contractId: "other" }, { sourceVersion: 2 }, { sourceReference: "other.pdf" }]) {
      expect(permittedPilotDraft({ ...source, ...patch }, draft)).toBe(false);
    }
  });
  it("rejects other VAT, legal name, address, role or postal code", () => {
    for (const patch of [{ normalizedNumber: "123456789" }, { jurisdictionCode: "ES" }, { legalName: "Other Lda" },
      { invoiceAddress: null }, { invoicePostalCode: "0000-000" }, { role: "CONTRACTING" as const }]) {
      expect(permittedPilotDraft(source, { ...draft, ...patch })).toBe(false);
    }
  });
});

import { generalLegalEntityDraftReleaseEnabled, draftRegistrationAllowed } from "./supplierLegalEntityDraftPilot";
it("requires separate explicit general release and approved development database", () => {
  vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_PILOT", "");
  expect(generalLegalEntityDraftReleaseEnabled()).toBe(false);
  vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_RELEASE", "APPROVED-1N");
  expect(generalLegalEntityDraftReleaseEnabled()).toBe(true);
  expect(draftRegistrationAllowed({ ...source, supplierId: "other", contractId: "other" }, draft, "LINK")).toBe(true);
  vi.stubEnv("NODE_ENV", "production");
  expect(generalLegalEntityDraftReleaseEnabled()).toBe(false);
});
