"use client";

import { useEffect, useRef, useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import {
  checkedLegalEntityDraftResponseSchema, legalEntityDraftInputSchema, prepareLegalEntityDraftResponseSchema, registeredLegalEntityDraftResponseSchema,
  type CheckedLegalEntityDraft, type PreparedLegalEntityDraft, type LegalEntityCandidate, type RegisteredLegalEntityDraft,
} from "@/lib/epoch-ai/finance/supplierLegalEntityDraft";

const endpoint = "/api/admin/epoch-ai/finance/supplier-legal-entity-draft";
const fieldClass = "mt-1 w-full rounded-md border border-slate-400 bg-white p-2 text-sm disabled:bg-slate-100";
type Choices = { legalName: string; taxNumber: string; address: string; postalCode: string };
const emptyChoices: Choices = { legalName: "", taxNumber: "", address: "", postalCode: "" };
const fieldLabels: Record<keyof Choices, string> = {
  legalName: "Legal company name", taxNumber: "VAT registration",
  address: "Invoice address (optional)", postalCode: "Invoice postal code (optional)",
};
const matchLabels = {
  VAT_MATCH: "Existing legal entity VAT match",
  NAME_MATCH: "Existing legal entity name match",
  LEGACY_TAX_MATCH: "Existing supplier tax number match",
};
const decisionLabels = {
  CREATE: "No exact identity match found", LINK: "Existing entity matches — link without duplication",
  ALREADY_LINKED: "This supplier relationship is already recorded", CONFLICT: "Possible identity conflict — manual review required",
};
const reasonLabels = {
  NO_MATCH: "No exact matching VAT or normalized company name was found.",
  EXACT_VAT_AND_NAME: "The canonical VAT and legal name match the existing entity. Link only the new draft relationship.",
  ROLE_EXISTS: "The entity already has this role for the selected supplier. No new record is needed.",
  IDENTITY_CONFLICT: "The identity matches are incomplete, ambiguous or conflicting.",
  RETIRED_RECORD: "A matched entity, registration or relationship is retired; manual review is required.",
  ADDRESS_CONFLICT: "Selected invoice address evidence differs from the existing entity. Do not overwrite it.",
  RESULT_LIMIT: "The result limit was reached. Manual review is required.",
  SOURCE_REFERENCE_LIMIT: "The document reference exceeds the audit field limit. Manual review is required.",
};
const errors: Record<string, string> = {
  SOURCE_CHANGED: "The supplier or original document changed. Prepare fresh evidence.",
  SOURCE_SIZE_CHANGED: "The original file changed. Prepare fresh evidence.",
  EXTRACTION_LIMITED: "The extraction is limited. Review the original manually.",
  VAT_REVIEW_REQUIRED: "The selected VAT number and jurisdiction are incompatible or unsupported.",
  ROLE_REVIEW_REQUIRED: "The role does not match the document classification. Review the original.",
  CANDIDATE_MISMATCH: "The selected evidence changed. Prepare fresh evidence.",
  ADDRESS_ROLE_MISMATCH: "Check the invoice address and role.",
  WRITE_RELEASE_LOCKED: "Draft registration is locked. No record was saved.",
  PILOT_SCOPE_REQUIRED: "This draft action is outside the currently authorized release.",
  EXISTING_IDENTITY_CHANGED: "The existing identity changed. Recheck the document and duplicate identity.",
  DUPLICATE_REVIEW_REQUIRED: "A possible matching identity now exists. Prepare and check again; do not create a duplicate.",
  CRM_CHANGED: "The supplier record changed. Prepare fresh evidence.",
  CONCURRENT_CHANGE: "Concurrent changes prevented the save. Prepare fresh evidence.",
  ADMIN_REQUIRED: "Active administrator authorization required.",
  SAVE_OUTCOME_UNKNOWN: "Save outcome could not be confirmed. Do not submit again. Reconcile the existing CRM identities first.",
  WRITE_VERIFICATION_FAILED: "Save verification failed; the transaction was not committed. Review before trying again.",
  INVALID_APPROVAL: "Explicit draft approval is required.",
};

export default function SupplierLegalEntityDraftPanel({ supplierId, contractId, disabled }: {
  supplierId: string; contractId: string; disabled: boolean;
}) {
  const [prepared, setPrepared] = useState<PreparedLegalEntityDraft | null>(null);
  const [checked, setChecked] = useState<CheckedLegalEntityDraft | null>(null);
  const [choices, setChoices] = useState<Choices>(emptyChoices);
  const [role, setRole] = useState("");
  const [jurisdiction, setJurisdiction] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [attributed, setAttributed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [approved, setApproved] = useState(false);
  const [saved, setSaved] = useState<RegisteredLegalEntityDraft | null>(null);
  const [saveUnknown, setSaveUnknown] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);

  function resetCheck() { setChecked(null); setApproved(false); setError(""); }
  const selected = (field: keyof Choices) => {
    const c = prepared?.candidates.find(c => c.field === field && String(c.candidateIndex) === choices[field]);
    return c ? { candidateIndex: c.candidateIndex, expectedValue: c.value } : null;
  };
  const input = prepared && legalEntityDraftInputSchema.safeParse({
    source: prepared.source, role, jurisdictionCode: jurisdiction,
    legalName: selected("legalName"), vat: selected("taxNumber"),
    invoiceAddress: selected("address"), invoicePostalCode: selected("postalCode"),
    originalDocumentReviewed: reviewed, sameEntityEvidenceReviewed: attributed,
  });
  const canCheck = !busy && !disabled && !saved && !saveUnknown && prepared && !prepared.extractionLimited && input && input.success &&
    role === prepared.suggestedRole && (!choices.postalCode || !!choices.address);

  const canSave = !!(canCheck && checked?.eligibleForDraft && checked.writeEnabled && approved);
  async function run(action: "PREPARE" | "CHECK" | "REGISTER") {
    if (inFlight.current || disabled || saved || saveUnknown || action === "CHECK" && !canCheck ||
        action === "REGISTER" && !canSave) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(true); setError(""); setChecked(null); setApproved(false);
    if (action === "PREPARE") {
      setPrepared(null); setChoices(emptyChoices); setRole(""); setJurisdiction(""); setReviewed(false); setAttributed(false);
    }
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        signal: controller.signal,
        body: JSON.stringify(action === "PREPARE" ? { action, supplierId, contractId }
          : { action, input: input && input.success ? input.data : null,
            ...(action === "REGISTER" ? { approved: true, approval: checked?.decision === "LINK" && checked.existing ? {
              decision: "LINK", legalEntityId: checked.existing.legalEntityId, taxRegistrationId: checked.existing.taxRegistrationId,
              entityUpdatedAt: checked.existing.entityUpdatedAt, taxUpdatedAt: checked.existing.taxUpdatedAt,
            } : { decision: "CREATE" } } : {}) }),
      });
      const json: unknown = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        const code = json && typeof json === "object" && "code" in json && typeof json.code === "string" ? json.code : "";
        if (action === "REGISTER" && (code === "SAVE_OUTCOME_UNKNOWN" || !errors[code])) {
          setSaveUnknown(true);
          throw new Error(errors.SAVE_OUTCOME_UNKNOWN);
        }
        throw new Error(errors[code] || "Draft review unavailable. Please prepare the evidence again.");
      }
      if (action === "PREPARE") {
        const p = prepareLegalEntityDraftResponseSchema.parse(json);
        if (p.source.supplierId !== supplierId || p.source.contractId !== contractId) throw new Error("Evidence does not match this document.");
        setPrepared(p);
      } else if (action === "CHECK") {
        const p = checkedLegalEntityDraftResponseSchema.parse(json);
        if (!prepared || Object.keys(prepared.source).some(key =>
            p.source[key as keyof typeof p.source] !== prepared.source[key as keyof typeof prepared.source])) {
          throw new Error("The source changed. Prepare fresh evidence.");
        }
        setChecked(p);
      } else {
        const result = registeredLegalEntityDraftResponseSchema.parse(json);
        if (!checked || JSON.stringify(result.source) !== JSON.stringify(checked.source) ||
            JSON.stringify(result.draft) !== JSON.stringify(checked.draft) || result.decision !== checked.decision ||
            result.decision === "LINK" && (result.legalEntityId !== checked.existing?.legalEntityId || result.taxRegistrationId !== checked.existing?.taxRegistrationId)) throw new Error(errors.SAVE_OUTCOME_UNKNOWN);
        setSaved(result);
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        const recognized = e instanceof Error && Object.values(errors).includes(e.message);
        if (action === "REGISTER" && (!recognized || e instanceof Error && e.message === errors.SAVE_OUTCOME_UNKNOWN)) {
          setSaveUnknown(true); setError(errors.SAVE_OUTCOME_UNKNOWN);
        } else setError(recognized ? e.message : "Legal entity draft review could not be completed. Prepare fresh evidence.");
      }
    } finally {
      if (inFlight.current === controller) { inFlight.current = null; if (!controller.signal.aborted) setBusy(false); }
    }
  }

  function candidateSelect(field: keyof Choices) {
    return <label className="block text-sm font-medium" key={field}>{fieldLabels[field]}
      <select className={fieldClass} value={choices[field]} disabled={busy} onChange={e => {
        setChoices(prev => ({ ...prev, [field]: e.target.value,
          ...(field === "address" && !e.target.value ? { postalCode: "" } : {}) }));
        resetCheck();
      }}>
        <option value="">Select evidence</option>
        {prepared?.candidates.filter((c: LegalEntityCandidate) => c.field === field).map(c =>
          <option key={c.candidateIndex} value={String(c.candidateIndex)}>{c.value} — line {c.sourceLine}</option>)}
      </select>
    </label>;
  }

  return <div className="space-y-3 border-t border-slate-200 pt-3">
    <h6 className="font-semibold">Prepare legal entity draft</h6>
    <p className="text-sm text-slate-600">Review the original, select the identity and role, then check the CRM. New registration or an existing-entity link requires explicit approval.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={actionButtonClass("review")} disabled={disabled || busy || !!saved || saveUnknown} onClick={() => void run("PREPARE")}>
        {busy && !prepared ? "Preparing…" : "Prepare draft evidence"}
      </button>
      <a href={`/api/admin/suppliers/${encodeURIComponent(supplierId)}/contracts/${encodeURIComponent(contractId)}/file`}
        target="_blank" rel="noopener noreferrer" className={actionButtonClass("review")}>Open original document</a>
    </div>
    {disabled && <p className="text-xs text-amber-800">Clear document classification and complete extraction are required for draft preparation.</p>}
    {error && <p role="alert" className="rounded bg-red-50 p-2 text-sm text-red-800">{error}</p>}
    {saved && <div role="status" className="space-y-2 rounded border border-green-300 bg-green-50 p-3 text-sm">
      <p className="font-semibold text-green-900">{saved.decision === "LINK" ? "Existing entity linked — draft relationship" : "Legal entity draft saved — unverified"}</p>
      <p>{saved.draft.legalName} — {saved.draft.taxNumber}</p>
      <p>{saved.draft.role === "INVOICING" ? "Invoicing" : "Contracting"} role: DRAFT. Legal entity: {saved.entityStatus}; VAT: {saved.taxStatus}. No new verification or payment beneficiary approval.</p>
      <p>Invoice address: {saved.draft.invoiceAddress} {saved.draft.invoicePostalCode}</p>
      <p>{saved.auditEventIds.length} creation audit {saved.auditEventIds.length === 1 ? "event" : "events"} recorded. Existing supplier profile, group, contracts and payables are unchanged.</p>
      <details className="break-all text-xs"><summary>Draft registration and audit record IDs</summary>
        <p>Legal entity: {saved.legalEntityId}</p><p>VAT: {saved.taxRegistrationId}</p><p>Role: {saved.roleAssignmentId}</p>
        {saved.auditEventIds.map(eventId => <p key={eventId}>Audit: {eventId}</p>)}
      </details>
      <p className="text-xs">Do not save again. Refresh Registered Legal Entities & Audit History to review the saved relationship.</p>
    </div>}
    {prepared && !saved && !saveUnknown && <div className="space-y-3">
      <p className="break-words text-xs text-slate-600">Source: {prepared.source.sourceReference} | Version {prepared.source.sourceVersion}</p>
      <details className="text-xs text-slate-600"><summary>Document SHA-256 fingerprint</summary><p className="break-all">{prepared.source.sourceFingerprint}</p></details>
      {prepared.extractionLimited || !prepared.suggestedRole ? <p className="text-sm text-amber-800">Manual review required; duplicate check unavailable for this evidence.</p> : <>
        <fieldset disabled={busy || disabled} className="grid gap-3 md:grid-cols-2">
          {candidateSelect("legalName")}{candidateSelect("taxNumber")}
          <label className="text-sm font-medium">VAT jurisdiction (two-letter code)
            <input className={fieldClass} value={jurisdiction} maxLength={2} placeholder="PT"
              onChange={e => { setJurisdiction(e.target.value.toUpperCase()); resetCheck(); }} />
          </label>
          <label className="text-sm font-medium">Proposed role (unverified)
            <select className={fieldClass} value={role} onChange={e => {
              setRole(e.target.value); setChoices(prev => ({ ...prev, address: "", postalCode: "" })); resetCheck();
            }}>
              <option value="">Select role</option>
              <option value={prepared.suggestedRole}>{prepared.suggestedRole === "INVOICING" ? "Invoicing entity" : "Contracting entity"}</option>
            </select>
          </label>
          {role === "INVOICING" && <>{candidateSelect("address")}{candidateSelect("postalCode")}</>}
        </fieldset>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={reviewed} disabled={busy || disabled}
          onChange={e => { setReviewed(e.target.checked); resetCheck(); }} />I reviewed the original document.</label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={attributed} disabled={busy || disabled}
          onChange={e => { setAttributed(e.target.checked); resetCheck(); }} />The selected identity and address evidence refer to the same party in this document. This is not independent verification.</label>
        <button type="button" className={actionButtonClass("review")} disabled={!canCheck} onClick={() => void run("CHECK")}>
          {busy ? "Checking…" : "Check duplicate identity"}
        </button>
      </>}
      {checked && <div role="status" className={`space-y-2 rounded border p-3 text-sm ${checked.eligibleForDraft ? "border-slate-300 bg-slate-50" : "border-amber-300 bg-amber-50"}`}>
        <p className="font-semibold">{decisionLabels[checked.decision]}</p>
        <p>{reasonLabels[checked.reason]}</p>
        {checked.existing && <p>Matched entity: {checked.existing.legalName} — Entity {checked.existing.entityStatus}, VAT {checked.existing.taxStatus}{checked.existing.roleStatus ? `; role ${checked.existing.roleStatus}` : ""}.</p>}
        <p>{checked.draft.legalName} — {checked.draft.taxNumber}</p>
        <p>Proposed role: {checked.draft.role === "INVOICING" ? "Invoicing entity" : "Contracting entity"} (unverified).</p>
        {checked.draft.invoiceAddress && <p>Invoice address: {checked.draft.invoiceAddress} {checked.draft.invoicePostalCode}</p>}
        {checked.duplicates.length > 0 && <ul className="list-disc pl-5">{checked.duplicates.map(d =>
          <li key={`${d.kind}:${d.id}`}>{matchLabels[d.kind]}: {d.name} ({d.status})</li>)}</ul>}
        {checked.truncated && <p>Results limited; further reconciliation is required.</p>}
        <p className="text-xs text-slate-600">The check compares normalized VAT and exact normalized legal names; it does not verify ownership, registration, VAT validity or payment beneficiary.</p>
      </div>}
      {checked?.writeEnabled && checked.eligibleForDraft && <label className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm">
        <input type="checkbox" checked={approved} disabled={busy || disabled}
          onChange={e => setApproved(e.target.checked)} />
        {checked.decision === "LINK" ? "I approve linking this existing legal entity to the selected supplier as a new unverified draft role. Existing entity and VAT records remain unchanged." : "I approve creating this separate unverified legal entity, VAT registration and draft role using the selected original document evidence."} No existing supplier information or payment beneficiary will change.
      </label>}
      <button type="button" className={actionButtonClass("confirm")} disabled={!canSave} onClick={() => void run("REGISTER")}>
        {checked?.writeEnabled && checked.eligibleForDraft ? checked.decision === "LINK" ? "Approve & link existing entity" : "Approve & save legal entity draft" : checked?.decision === "ALREADY_LINKED" ? "Relationship already recorded" : "Save legal entity draft — locked"}
      </button>
    </div>}
  </div>;
}
