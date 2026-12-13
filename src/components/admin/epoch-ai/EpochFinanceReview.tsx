"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Loader2 } from "lucide-react";

import AccountingDocumentUploadForm from "@/components/admin/accounting/AccountingDocumentUploadForm";
import SavedDocumentReviewPanel from "@/components/admin/accounting/SavedDocumentReviewPanel";
import {
  accountingCategoryLabels, FINANCE_DOCUMENT_ACCEPT, financeDocumentRoutes,
} from "@/lib/accounting/financeDocumentRouting";
import type { FinanceDocumentReview } from "@/app/api/admin/epoch-ai/finance/documents/route";
import EpochFinancePeriodReview from "./EpochFinancePeriodReview";
import SavedFinanceDocumentPicker, { type SavedFinanceDocument } from "./SavedFinanceDocumentPicker";

const routeLink = "font-semibold text-[#8B0000] underline";

export default function EpochFinanceReview() {
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [saved, setSaved] = useState<SavedFinanceDocument | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [assessment, setAssessment] = useState<FinanceDocumentReview | null>(null);
  const [reviewingDraft, setReviewingDraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const [year, month] = period.split("-").map(Number);
  const validPeriod = Number.isInteger(year) && year >= 2000 && year <= 2100 && month >= 1 && month <= 12;
  const destination = assessment?.module ? financeDocumentRoutes[assessment.module] : null;
  const accountingUpload = assessment?.accountingUpload;
  const existingUpload = accountingUpload?.duplicate ?? (saved ? {
    label: saved.title, href: `/api/admin/finance/documents/${encodeURIComponent(saved.id)}/download`,
  } : null);
  const controlsDisabled = busy || reviewingDraft;

  async function assess() {
    if (busy || reviewingDraft || (!file && !saved)) return;
    if (!window.confirm(
      "Authorize sending this selected Finance document to OpenAI? Confirm that the document is permitted for external AI processing."
    )) return;
    setBusy(true);
    setAssessment(null);
    setError("");
    try {
      const form = new FormData();
      if (file) form.set("document", file);
      else if (saved) form.set("savedDocumentId", saved.id);
      const response = await fetch("/api/admin/epoch-ai/finance/documents", {
        method: "POST",
        headers: { "X-Epoch-AI-Authorization": "confirmed" },
        cache: "no-store",
        body: form,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) throw new Error(result?.error || "The document assessment could not be completed.");
      setAssessment(result);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "The document assessment could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-8">
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-bold text-[#001F3F]">Assess a Finance document</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-sm font-medium">
            Upload a document
            <input ref={fileInput} type="file" accept={FINANCE_DOCUMENT_ACCEPT} disabled={controlsDisabled}
              onChange={(event) => {
                const chosen = event.target.files?.[0] ?? null;
                setAssessment(null);
                setError("");
                if (chosen && chosen.size > 4 * 1024 * 1024) {
                  event.target.value = "";
                  setFile(null);
                  setError("Choose a document up to 4 MB.");
                  return;
                }
                setFile(chosen);
                if (chosen) setSaved(null);
              }}
              className="mt-2 block w-full text-sm file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:font-semibold" />
            <span className="mt-1 block text-xs text-slate-600">PDF, image, Word, Excel, CSV or text · 4 MB per file</span>
          </label>
          <SavedFinanceDocumentPicker selected={saved} disabled={controlsDisabled} onSelect={(item) => {
            setSaved(item);
            setAssessment(null);
            setError("");
            if (item) {
              setFile(null);
              if (fileInput.current) fileInput.current.value = "";
            }
          }} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={controlsDisabled || (!file && !saved)} onClick={() => void assess()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#8B0000] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}{busy ? "Assessing…" : "Assess document"}
          </button>
          <p className="text-xs text-slate-600">This sends the selected document to the configured AI provider for analysis.</p>
        </div>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {assessment && (
          <div aria-live="polite" className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
            <h3 className="break-words font-semibold text-[#001F3F]">{assessment.fileName}</h3>
            <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
              <div><dt className="font-medium">Suggested Admin module</dt><dd>{destination?.label ?? "Needs manual review"}</dd></div>
              <div><dt className="font-medium">Accounting category</dt><dd>{assessment.category ? accountingCategoryLabels[assessment.category] : "Needs manual review"}</dd></div>
              <div><dt className="font-medium">Document type</dt><dd>{assessment.documentKind || "Unclear"}</dd></div>
              <div><dt className="font-medium">Printed date</dt><dd>{assessment.documentDate ?? "Unverified"}</dd></div>
              {assessment.counterparty && <div><dt className="font-medium">Counterparty</dt><dd>{assessment.counterparty}</dd></div>}
              {assessment.reference && <div><dt className="font-medium">Reference</dt><dd>{assessment.reference}</dd></div>}
              {assessment.amount && <div><dt className="font-medium">Printed amount</dt><dd>{assessment.currency || "Currency unverified"} {assessment.amount}</dd></div>}
            </dl>
            {assessment.evidence && <p className="break-words">{assessment.evidence}</p>}
            {assessment.missing.length > 0 && <ul className="list-disc space-y-1 pl-5">
              {assessment.missing.map((item, index) => <li key={index}>{item}</li>)}
            </ul>}
            {assessment.existing.length > 0 && <details>
              <summary className="cursor-pointer font-semibold">Records with the same reference ({assessment.existing.length})</summary>
              <ul className="mt-2 space-y-1">
                {assessment.existing.map(({ label, href }) => <li key={href}><a className={routeLink} href={href}>{label}</a></li>)}
              </ul>
            </details>}
            {assessment.bankCandidates && (assessment.bankCandidates.candidates.length > 0 || assessment.bankCandidates.limited) && <details open>
              <summary className="cursor-pointer font-semibold">Possible bank movements</summary>
              <ul className="mt-2 space-y-2">
                {assessment.bankCandidates.candidates.map((movement) => <li key={movement.id}>
                  <a className={routeLink} href={`/admin/finance/bank-statements/${encodeURIComponent(movement.statementId)}`}>
                    {movement.date} · {movement.account} · {movement.currency} {movement.amount.toFixed(2)}
                    {movement.reference && ` · Ref. ${movement.reference}`}
                  </a>
                  <p className="text-xs text-slate-600">{movement.reasons.join(" · ")}</p>
                </li>)}
              </ul>
              {assessment.bankCandidates.limited && <p className="mt-2 text-xs text-amber-900">
                The search reached its result limit. Check the statement for other possible matches.
              </p>}
            </details>}
            {existingUpload && <p className="rounded-lg bg-amber-50 p-3 text-amber-900">
              Already uploaded. <a href={existingUpload.href} className="font-semibold underline">{existingUpload.label}</a>
            </p>}
            {accountingUpload && !accountingUpload.duplicate &&
              <p className="text-sm text-slate-700">No matching upload found.</p>}
            <div className="flex flex-wrap items-center gap-4">
              {destination && <a href={destination.href} className={routeLink}>Open {destination.label}</a>}
              {saved && !!assessment.bankCandidates?.candidates.length &&
                <Link href={`/admin/finance/documents/${encodeURIComponent(saved.id)}/edit`} className={routeLink}>Review document links</Link>}
              {assessment.module === "statement" && <Link href="/admin/accounting/bank-statements/upload" className={routeLink}>Open Bank Statement upload</Link>}
              {file && accountingUpload && !accountingUpload.duplicate && !reviewingDraft &&
                <button type="button" onClick={() => setReviewingDraft(true)}
                  className="rounded-lg bg-[#001F3F] px-4 py-2 text-sm font-semibold text-white">
                  Review filled Accounting form
                </button>}
            </div>
          </div>
        )}
      </section>
      {reviewingDraft && file && accountingUpload && (
        <section aria-label="Filled Accounting document form" className="space-y-4">
          <h2 className="text-lg font-bold text-[#001F3F]">Review Accounting document</h2>
          <AccountingDocumentUploadForm options={accountingUpload.options} defaultYear={year} defaultMonth={month}
            defaultCategory="EXPENSES_PURCHASES"
            assisted={{ file, draft: accountingUpload.draft, onClose: () => setReviewingDraft(false) }} />
        </section>
      )}
      <EpochFinancePeriodReview />
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="block text-sm font-semibold">
            Accounting month for statement review
            <input type="month" value={period} onChange={(event) => setPeriod(event.target.value)}
              min="2000-01" max="2100-12" className="mt-1 block rounded-lg border px-3 py-2 font-normal" />
          </label>
          {validPeriod && <div className="flex flex-wrap gap-4 text-sm">
            <a href={`/admin/accounting/${year}/${month}`} className={routeLink}>Open Monthly Accounting</a>
            <a href={financeDocumentRoutes.statement.href} className={routeLink}>Import bank movements</a>
          </div>}
        </div>
        {validPeriod && <SavedDocumentReviewPanel key={period} year={year} month={month} financeScope />}
      </section>
    </div>
  );
}
