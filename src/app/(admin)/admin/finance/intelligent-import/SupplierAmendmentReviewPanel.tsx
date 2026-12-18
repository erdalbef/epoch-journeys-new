"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { isOperationalContactAmendmentField } from "@/lib/epoch-ai/finance/supplierLegalEntityReview";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { parseSupplierAmendmentPreview, selectableCandidate, type AmendmentPreview, type PreviewProposal } from "@/lib/epoch-ai/finance/parseSupplierAmendmentPreview";

import { parseSupplierAmendmentHistory, parseSupplierAmendmentApplied, type SupplierAmendmentHistory } from "@/lib/epoch-ai/finance/supplierAmendmentHistoryClient";

const labels: Record<PreviewProposal["fieldName"], string> = {
  legalName: "Legal company name", taxNumber: "VAT / tax number", address: "Address", postalCode: "Postal code",
  website: "Website", email: "Email", phone: "Telephone",
};
const methods = {
  OFFICIAL_REGISTRY: "Official registry", OFFICIAL_REGISTRATION_DOCUMENT: "Official registration document",
  OFFICIAL_WEBSITE: "Official website", DIRECT_SUPPLIER_CONFIRMATION: "Direct supplier confirmation",
} as const;
type Method = keyof typeof methods;
function allowedMethods(field: PreviewProposal["fieldName"]): Method[] {
  if (field === "legalName" || field === "taxNumber") return ["OFFICIAL_REGISTRY", "OFFICIAL_REGISTRATION_DOCUMENT"];
  if (field === "address" || field === "postalCode") return ["OFFICIAL_REGISTRY", "OFFICIAL_REGISTRATION_DOCUMENT", "OFFICIAL_WEBSITE", "DIRECT_SUPPLIER_CONFIRMATION"];
  return ["OFFICIAL_WEBSITE", "DIRECT_SUPPLIER_CONFIRMATION"];
}

export default function SupplierAmendmentReviewPanel({ supplierId, contractId }: { supplierId: string; contractId: string }) {
  const group = useId();
  const active = useRef<AbortController | null>(null);
  const [preview, setPreview] = useState<AmendmentPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [original, setOriginal] = useState(false);
  const [independent, setIndependent] = useState(false);
  const [method, setMethod] = useState<Method | "">("");
  const [reference, setReference] = useState("");
  const [history, setHistory] = useState<SupplierAmendmentHistory | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [appliedMessage, setAppliedMessage] = useState("");
  const historyActive = useRef<AbortController | null>(null);

  const loadHistory = useCallback(async (cursor?: string) => {
    historyActive.current?.abort();
    const controller = new AbortController();
    historyActive.current = controller;
    setHistoryBusy(true); setHistoryError("");
    if (!cursor) setHistory(null);
    const timer = window.setTimeout(() => controller.abort(), 20000);
    try {
      const query = new URLSearchParams({ supplierId });
      if (cursor) query.set("cursor", cursor);
      const response = await fetch(`/api/admin/epoch-ai/finance/supplier-amendments?${query.toString()}`, {
        cache: "no-store", signal: controller.signal,
      });
      if (!response.ok) throw new Error("Amendment history unavailable.");
      const result = parseSupplierAmendmentHistory(await response.json(), supplierId);
      if (!result) throw new Error("Invalid amendment history response.");
      if (historyActive.current !== controller || controller.signal.aborted) return;
      setHistory(previous => {
        if (!cursor || !previous || !previous.historyAvailable || !result.historyAvailable) return result;
        const seen = new Set(previous.events.map(event => event.eventId));
        return { ...result, events: [...previous.events, ...result.events.filter(event => !seen.has(event.eventId))] };
      });
    } catch {
      if (historyActive.current === controller) { setHistory(null); setHistoryError("Approval status or history unavailable. Writes remain disabled."); }
    } finally {
      window.clearTimeout(timer);
      if (historyActive.current === controller) { historyActive.current = null; setHistoryBusy(false); }
    }
  }, [supplierId]);

  useEffect(() => {
    void loadHistory();
    return () => {
      active.current?.abort(); active.current = null;
      historyActive.current?.abort(); historyActive.current = null;
    };
  }, [loadHistory]);
  function resetSelection(index: number | null) {
    setSelected(index); setOriginal(false); setIndependent(false); setMethod(""); setReference("");
  }
  async function load() {
    if (active.current) return;
    const controller = new AbortController(); active.current = controller;
    setBusy(true); setPreview(null); setError(""); setAppliedMessage(""); resetSelection(null);
    const timer = window.setTimeout(() => controller.abort(), 45000);
    try {
      const response = await fetch("/api/admin/epoch-ai/finance/supplier-amendment-preview", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supplierId, contractId }), cache: "no-store", signal: controller.signal,
      });
      if (!response.ok) throw new Error(response.status === 422 ? "Document cannot be prepared safely; review the original manually." : response.status === 409 ? "Source changed. Analyze the document again." : response.status === 429 ? "Review limit reached. Try again later." : "Amendment preview unavailable.");
      const data: unknown = await response.json();
      if (active.current !== controller || controller.signal.aborted) return;
      const result = parseSupplierAmendmentPreview(data, supplierId, contractId);
      if (!result || result.proposals.some(p => !isOperationalContactAmendmentField(p.fieldName))) {
        throw new Error("Invalid operational contact preview. Analyze the document again.");
      }
      setPreview(result);
    } catch (failure) {
      if (active.current === controller) setError(controller.signal.aborted ? "Preview timed out." : failure instanceof Error ? failure.message : "Preview failed.");
    } finally {
      window.clearTimeout(timer);
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }
  const current = preview?.proposals.find(p => p.candidateValues.some(c => c.candidateIndex === selected && selectableCandidate(p, c)));
  const chosen = current?.candidateValues.find(c => c.candidateIndex === selected);
  const complete = !!(current && chosen && original && independent && method && allowedMethods(current.fieldName).includes(method) && reference.trim() && !/[\u0000-\u001f\u007f]/.test(reference));
  const canApply = history?.writeEnabled === true && history.historyAvailable && !historyBusy;
  async function applySelected() {
    if (active.current || !preview || !current || !chosen || !complete || !canApply) return;
    if (!window.confirm(`Approve and apply the independently verified change to ${labels[current.fieldName]}?\n\nCurrent: ${current.currentValue ?? "Not recorded"}\nNew: ${chosen.value}`)) return;
    const controller = new AbortController(); active.current = controller;
    setBusy(true); setError(""); setAppliedMessage("");
    const timer = window.setTimeout(() => controller.abort(), 60000);
    try {
      const response = await fetch("/api/admin/epoch-ai/finance/supplier-amendments", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal: controller.signal,
        body: JSON.stringify({
          supplierId, contractId, fieldName: current.fieldName, candidateIndex: chosen.candidateIndex,
          expectedValue: chosen.value, expectedCurrentValue: current.currentValue,
          expectedSupplierUpdatedAt: preview.expectedSupplierUpdatedAt,
          sourceVersion: preview.source.version, sourceUpdatedAt: preview.source.updatedAt,
          sourceFingerprint: preview.source.fingerprint, approved: true,
          originalDocumentReviewed: original, independentEvidenceReviewed: independent,
          verificationMethod: method, verificationReference: reference.trim(),
        }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (active.current !== controller || controller.signal.aborted) return;
      if (!response.ok) {
        const code = typeof body === "object" && body !== null && "code" in body ? body.code : null;
        if (code === "IDENTITY_COLLISION_REVIEW_REQUIRED") throw new Error("Matching legal identity in another CRM record. Review manually.");
        if (code === "WRITE_RELEASE_LOCKED") throw new Error("Supplier amendment approval is not released.");
        if (response.status === 409) throw new Error("The review is no longer current. Prepare a fresh review.");
        throw new Error("Amendment could not be confirmed.");
      }
      const applied = parseSupplierAmendmentApplied(body, supplierId, current.fieldName);
      if (!applied) throw new Error("Amendment result could not be verified.");
      setAppliedMessage(`${labels[current.fieldName]} updated. Audit event: ${applied.eventId}`);
    } catch (failure) {
      if (active.current === controller) {
        setError((controller.signal.aborted ? "Request timed out; the outcome is unknown." :
          failure instanceof Error ? failure.message : "Amendment could not be confirmed.") +
          " Check current CRM and audit history before preparing another review.");
      }
    } finally {
      window.clearTimeout(timer);
      if (active.current === controller) {
        active.current = null; setBusy(false); setPreview(null); resetSelection(null);
        void loadHistory();
      }
    }
  }
  return (
    <section className="space-y-3 rounded-md border bg-white p-3">
      <h5 className="font-semibold">Individual Supplier Contact Field Review</h5>
      <p className="text-xs text-slate-600">Review the original document and current CRM before approving a contact field. Legal identity, VAT and document addresses require separate legal entity review. Preparing a review never saves a change.</p>
      <div role="status" className={canApply ? "text-xs text-emerald-700" : "rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"}>
        {historyBusy ? "Checking amendment availability..." : canApply ? "Individual field approval available; explicit confirmation is required." : "Approval not available. Review remains read-only."}
      </div>
      <button type="button" onClick={load} disabled={busy} className={actionButtonClass("review")}>{busy ? "Preparing evidence..." : "Prepare field review"}</button>
      {appliedMessage && <p role="status" className="break-words text-sm text-emerald-700">{appliedMessage}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {preview && <div className="space-y-3" aria-live="polite">
        <div className="text-xs break-words text-slate-600">
          Source: {preview.source.reference} | Version {preview.source.version} | CRM snapshot: {preview.expectedSupplierUpdatedAt}
          <details><summary className="cursor-pointer">Document SHA-256 fingerprint</summary><p className="break-all font-mono">{preview.source.fingerprint}</p></details>
          <a className={actionButtonClass("review")} href={`/api/admin/suppliers/${encodeURIComponent(supplierId)}/contracts/${encodeURIComponent(contractId)}/file`} target="_blank" rel="noopener noreferrer">Open original document</a>
        </div>
        <p className="text-sm">{preview.summary.missingValues} missing | {preview.summary.possibleCorrections} possible corrections | {preview.summary.conflictingFields} conflicts</p>
        {preview.proposals.length === 0 ? <p className="text-sm">No field changes proposed. Completeness is not verified.</p> : <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b"><th className="p-2">Field</th><th className="p-2">Current CRM</th><th className="p-2">Document candidate / select one</th></tr></thead>
            <tbody>{preview.proposals.map(p => <tr key={p.fieldName} className="border-b align-top">
              <th scope="row" className="p-2 font-medium">{labels[p.fieldName]}<p className="text-xs font-normal text-slate-600">{p.reason === "MISSING_VALUE" ? "Addition" : p.reason === "POSSIBLE_CORRECTION" ? "Possible correction" : "Conflict - blocked"}</p></th>
              <td className="p-2 break-words">{p.currentValue?.trim() || "Not recorded"}</td>
              <td className="space-y-2 p-2">{p.candidateValues.map(c => <label key={c.candidateIndex} className="flex items-start gap-2">
                <input type="radio" name={group} checked={selected === c.candidateIndex} disabled={busy || !selectableCandidate(p,c)} onChange={() => resetSelection(c.candidateIndex)} />
                <span className="min-w-0 break-words">{c.value}<span className="block text-xs text-slate-600">Extracted line {c.sourceLine} | {c.attribution === "UNASSIGNED" ? "Ownership unestablished" : "Supplier-labelled; not verified"}</span></span>
              </label>)}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        {current && chosen && <fieldset disabled={busy} className="space-y-2 rounded border p-3 text-sm">
          <h6 className="font-semibold">Review {labels[current.fieldName]}</h6>
          <p className="break-words">{current.currentValue?.trim() || "Not recorded"} to {chosen.value}</p>
          <label className="flex items-start gap-2"><input type="checkbox" checked={original} onChange={e => setOriginal(e.target.checked)} />I reviewed the original document and confirmed the extracted value.</label>
          <label className="flex items-start gap-2"><input type="checkbox" checked={independent} onChange={e => setIndependent(e.target.checked)} />I independently checked ownership, accuracy and purpose against suitable evidence.</label>
          <label className="block">Verification method<select className="block w-full rounded border p-2" value={method} onChange={e => { const v = e.target.value; setMethod(allowedMethods(current.fieldName).find(m => m === v) || ""); setIndependent(false); }}><option value="">Select method</option>{allowedMethods(current.fieldName).map(m => <option key={m} value={m}>{methods[m]}</option>)}</select></label>
          <label className="block">Verification reference<input className="block w-full rounded border p-2" value={reference} maxLength={500} onChange={e => { setReference(e.target.value); setIndependent(false); }} /></label>
          <p className="text-xs text-slate-600">{!canApply ? "Approval is locked. No review selections are saved." : complete ? "Checklist complete. Confirm to apply only this field and record the audit event." : "Complete the checklist before approval."}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={actionButtonClass("confirm")} disabled={!canApply || !complete || busy} onClick={() => void applySelected()}>{busy ? "Working..." : "Approve & apply field"}</button>
            <button type="button" className={actionButtonClass("secondary")} onClick={() => resetSelection(null)}>Clear selection</button>
          </div>
        </fieldset>}
      </div>}
      <section className="space-y-2 border-t pt-3" aria-label="Supplier amendment history">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h6 className="font-semibold text-sm">Supplier amendment history</h6>
          <button type="button" className={actionButtonClass("secondary")} disabled={historyBusy || busy} onClick={() => void loadHistory()}>Refresh history</button>
        </div>
        {historyError && <p role="alert" className="text-xs text-red-700">{historyError}</p>}
        {history && !history.historyAvailable && <p className="text-xs text-slate-600">Audit history is not released yet. No history query was performed.</p>}
        {history?.historyAvailable && (history.events.length === 0 ? <p className="text-xs text-slate-600">No applied amendments recorded.</p> : <div className="space-y-2">
          {history.events.map(event => <details key={event.eventId} className="rounded border p-2 text-xs">
            <summary className="cursor-pointer break-words font-medium">{labels[event.fieldName]} · {event.createdAt.slice(0, 19).replace("T", " ")} UTC</summary>
            <p className="mt-2 break-words"><strong>Previous:</strong> {event.previousValue ?? "Not recorded"}</p>
            <p className="break-words"><strong>New:</strong> {event.newValue}</p>
            <p className="break-words">Approved by {event.actorName || event.actorId}</p>
            <p className="break-words">{methods[event.verificationMethod]} · {event.verificationReference}</p>
            <p className="break-words">Evidence: {event.sourceReference || event.sourceContractId}, line {event.sourceLine}</p>
            <a className="underline" href={`/api/admin/suppliers/${encodeURIComponent(supplierId)}/contracts/${encodeURIComponent(event.sourceContractId)}/file`} target="_blank" rel="noopener noreferrer">Open original document</a>
            <p className="break-all font-mono">SHA-256: {event.sourceFingerprint}</p>
            <p className="break-all">Audit event: {event.eventId}</p>
          </details>)}
          {history.nextCursor && <button type="button" className={actionButtonClass("secondary")} disabled={historyBusy || busy} onClick={() => void loadHistory(history.nextCursor ?? undefined)}>Load earlier amendments</button>}
        </div>)}
      </section>
    </section>
  );
}
