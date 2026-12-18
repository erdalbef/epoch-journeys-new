import "server-only";
import type { LegalEntityDraft, LegalEntitySource } from "./supplierLegalEntityDraft";

// First registration is intentionally restricted to the invoice/identity reviewed
// by the operator in Stage 1K (source IDs confirmed in Stage 1E).
// The flag exists only in a separately started local development process.
const scope = {
  supplierId: "cmtgzphzg0000c1ngzikg8q9j",
  contractId: "cmu5a9iva0001c17wcto4oump",
  sourceReference: "H05 AE 114.pdf",
  sourceVersion: 1,
};
const host = "ep-lively-glade-aiw7trwk.c-4.us-east-1.aws.neon.tech";
const pooler = "ep-lively-glade-aiw7trwk-pooler.c-4.us-east-1.aws.neon.tech";
function target(value: string | undefined, direct: boolean) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.username || !url.password ||
        url.hash || !/^\/[^/]+$/.test(url.pathname) ||
        (url.port && url.port !== "5432") ||
        !["require", "verify-ca", "verify-full"].includes(url.searchParams.get("sslmode") || "") ||
        (url.searchParams.has("schema") && url.searchParams.get("schema") !== "public") ||
        (direct ? url.hostname !== host : ![host, pooler].includes(url.hostname))) return null;
    // Reject connection options capable of redirecting the actual connection.
    for (const key of url.searchParams.keys()) {
      if (!["sslmode", "schema", "pgbouncer", "connect_timeout", "pool_timeout", "connection_limit", "channel_binding"].includes(key) || url.searchParams.getAll(key).length !== 1) return null;
    }
    return url;
  } catch { return null; }
}
export function approvedLocalDraftDatabase() {
  if (process.env.NODE_ENV !== "development") return false;
  const database = target(process.env.DATABASE_URL, false);
  const direct = target(process.env.DIRECT_URL, true);
  return !!database && !!direct && database.pathname === direct.pathname;
}
export function supplierLegalEntityDraftPilotEnabled() {
  return approvedLocalDraftDatabase() && process.env.EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_PILOT === "APPROVED-1L-HOTEL-REGINA";
}
export function generalLegalEntityDraftReleaseEnabled() {
  return approvedLocalDraftDatabase() && process.env.EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_RELEASE === "APPROVED-1N";
}
export function legalEntityDraftWritesEnabled() {
  return generalLegalEntityDraftReleaseEnabled() || supplierLegalEntityDraftPilotEnabled();
}
export function draftRegistrationSourceAllowed(source: LegalEntitySource) {
  return generalLegalEntityDraftReleaseEnabled() || supplierLegalEntityDraftPilotEnabled() && permittedPilotSource(source);
}
export function draftRegistrationAllowed(source: LegalEntitySource, draft: LegalEntityDraft, decision: "CREATE" | "LINK") {
  return generalLegalEntityDraftReleaseEnabled() || decision === "CREATE" && supplierLegalEntityDraftPilotEnabled() && permittedPilotDraft(source, draft);
}
export function permittedPilotSource(source: LegalEntitySource) {
  return Object.entries(scope).every(([key, value]) => source[key as keyof LegalEntitySource] === value);
}
function normalized(value: string | null) {
  return value?.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[–—]/g, "-").toLowerCase().trim().replace(/\s+/g, " ") || "";
}
export function permittedPilotDraft(source: LegalEntitySource, draft: LegalEntityDraft) {
  return permittedPilotSource(source) && draft.role === "INVOICING" && draft.status === "DRAFT" &&
    draft.taxKind === "VAT" && draft.jurisdictionCode === "PT" && draft.normalizedNumber === "503173991" &&
    normalized(draft.legalName) === "vasco filipe perfeiro - empreendimentos turisticos e hoteleiro, lda" &&
    normalized(draft.invoiceAddress) === "rua conego formigao, 12" && draft.invoicePostalCode === "2495-417";
}
