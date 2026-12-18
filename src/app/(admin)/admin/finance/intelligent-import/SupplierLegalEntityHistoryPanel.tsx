"use client";
import { useEffect, useRef, useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { supplierLegalEntityHistorySchema, type SupplierLegalEntityHistory } from "@/lib/epoch-ai/finance/supplierLegalEntityHistory";

import SupplierLegalEntityVerificationPanel, { type VerificationDocumentOption } from "./SupplierLegalEntityVerificationPanel";

const roleLabels = { CONTRACTING: "Contracting entity", INVOICING: "Invoicing entity", PAYMENT_BENEFICIARY: "Payment beneficiary" };
const targetLabels = { ENTITY: "Legal entity", TAX_REGISTRATION: "Tax registration", ROLE_ASSIGNMENT: "Supplier relationship" };
export default function SupplierLegalEntityHistoryPanel({ supplierId, documents }: { supplierId: string; documents: VerificationDocumentOption[] }) {
  const [history, setHistory] = useState<SupplierLegalEntityHistory | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);
  async function load() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller; setBusy(true); setError(""); setHistory(null);
    const timer = window.setTimeout(()=>controller.abort(), 25000);
    try {
      const response = await fetch("/api/admin/epoch-ai/finance/supplier-legal-entity-draft", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "HISTORY", supplierId }), cache: "no-store", signal: controller.signal,
      });
      if (!response.ok) throw new Error("Legal entity history unavailable.");
      const parsed = supplierLegalEntityHistorySchema.safeParse(await response.json());
      if (!parsed.success || parsed.data.supplierId !== supplierId) throw new Error("Invalid history response.");
      if (!controller.signal.aborted) setHistory(parsed.data);
    } catch { setError("Legal entity history could not be loaded. Please refresh."); }
    finally { window.clearTimeout(timer); if (active.current===controller) { active.current=null;setBusy(false); } }
  }
  return <section className="space-y-3 rounded-md border border-slate-200 p-3" aria-label="Supplier legal entities and audit history">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h5 className="font-semibold">Registered Legal Entities & Audit History</h5>
      <button type="button" className={actionButtonClass("review")} disabled={busy} onClick={()=>void load()}>
        {busy ? "Loading…" : history ? "Refresh legal entity history" : "View legal entities & history"}
      </button>
    </div>
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    {history && <div className="space-y-3" aria-live="polite">
      {!history.roles.length && <p className="text-sm text-slate-600">No legal entity relationships recorded for this supplier.</p>}
      {history.roles.map(r=><article key={r.roleAssignmentId} className="space-y-1 rounded border bg-slate-50 p-3 text-sm">
        <p className="font-semibold">{r.legalName}</p>
        <p>Entity: {r.entityStatus} | {roleLabels[r.role]}: {r.roleStatus}</p>
        {history.taxes.filter(t=>t.legalEntityId===r.legalEntityId).map(t=><p key={t.taxRegistrationId}>{t.taxKind==="VAT"?"VAT":"Tax ID"}: {t.taxNumber} ({t.jurisdictionCode}) — {t.status}</p>)}
        {r.invoiceAddress && <p>Invoice address: {r.invoiceAddress} {r.invoicePostalCode}</p>}
        <p className="text-xs text-slate-600">Created: {r.createdAt.slice(0,19).replace("T"," ")} UTC</p>
        <details className="break-all text-xs"><summary>Record IDs</summary><p>Entity: {r.legalEntityId}</p><p>Role: {r.roleAssignmentId}</p></details>
      </article>)}
      {history.roles.length>0 && <div className="space-y-2">
        <h6 className="font-semibold text-sm">Legal entity audit history</h6>
        {history.events.length===0 && <p className="text-xs text-slate-600">No audit events returned.</p>}
        {history.events.map(e=><details key={e.eventId} className="rounded border p-2 text-xs">
          <summary className="cursor-pointer font-medium">{targetLabels[e.target]} — {e.action} · {e.createdAt.slice(0,19).replace("T"," ")} UTC</summary>
          <p className="mt-1">Recorded by: {e.actorName || e.actorId}</p>
          {e.sourceContractId ? <>
            <p className="break-words">Evidence: {e.sourceReference || e.sourceContractId}</p>
            <a className="underline" href={`/api/admin/suppliers/${encodeURIComponent(supplierId)}/contracts/${encodeURIComponent(e.sourceContractId)}/file`} target="_blank" rel="noopener noreferrer">Open original document</a>
            {e.sourceFingerprint && <p className="break-all font-mono">SHA-256: {e.sourceFingerprint}</p>}
          </> : e.officialVerificationReference ? <div className="space-y-1">
            <p>Method: administrator-reviewed official registry</p>
            <p className="break-words">Official reference: {e.officialVerificationReference}</p>
            <p className="text-slate-600">Recorded administrator attestation; Epoch did not authenticate the independent source.</p>
          </div> : <p className="text-slate-600">Source details are unavailable or belong to another supplier.</p>}
          <p className="break-all">Audit event: {e.eventId}</p>
        </details>)}
      </div>}
      <SupplierLegalEntityVerificationPanel history={history} documents={documents} />
      {history.truncated && <p className="text-sm text-amber-800">History limited to 20 relationships, 60 tax registrations and 100 events. Further records require separate review.</p>}
      <p className="text-xs text-slate-600">Recorded statuses are shown separately. A draft relationship does not verify the entity, tax identity or payment beneficiary.</p>
    </div>}
  </section>;
}
