"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";

import type { OriginalReviewStatus } from "@/lib/accounting/readReviewDocument";
import type { SavedDocumentReview } from "@/lib/accounting/reviewSavedDocuments";

const reviewLabels: Record<OriginalReviewStatus, string> = {
  "reference-found": "Reference found in original",
  "text-read": "Original text read",
  available: "Original available",
  unreadable: "Original needs manual reading",
  unavailable: "Original could not be opened",
  "not-checked": "Original awaiting review",
};

const matchLabels = {
  linked: "Recorded link",
  possible: "Possible match",
  "internal-transfer": "Recorded internal transfer",
  "no-document": "No document found",
} as const;

function DocumentEvidence({ document }: { document: SavedDocumentReview["awaitingPayment"][number] }) {
  const filingPeriod = document.filingPeriod
    ? `Filed in ${document.filingPeriod.year}-${String(document.filingPeriod.month).padStart(2, "0")}`
    : null;
  return (
    <div>
      <a href={`/api/admin/finance/documents/${encodeURIComponent(document.id)}/download`}
        className="font-semibold text-[#8B0000] underline">
        {document.title}
      </a>
      <p className="text-xs text-slate-600">
        {[document.invoiceDate && `Document date ${document.invoiceDate}`, filingPeriod, reviewLabels[document.original]].filter(Boolean).join(" · ")}
      </p>
      {document.reasons.length > 0 && <p className="text-xs text-slate-600">{document.reasons.join(" · ")}</p>}
    </div>
  );
}

export default function SavedDocumentReviewPanel({
  year, month, financeScope = false,
}: { year: number; month: number; financeScope?: boolean }) {
  const [review, setReview] = useState<SavedDocumentReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function runReview() {
    setBusy(true);
    setReview(null);
    setError("");
    try {
      const params = new URLSearchParams({ year: String(year), month: String(month) });
      if (financeScope) params.set("scope", "finance");
      const response = await fetch(`/api/admin/accounting/review-saved-documents?${params}`, {
        method: "POST",
        cache: "no-store",
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(data?.error ?? "Saved document review is unavailable.");
      }
      setReview(await response.json() as SavedDocumentReview);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Saved document review is unavailable.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Review saved financial documents" className="mt-5 rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold text-[#0B1F3A]">Epoch AI saved document review</h4>
        <button type="button" disabled={busy} onClick={() => void runReview()}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 font-semibold text-[#8B0000] disabled:opacity-60">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {busy ? "Reviewing…" : review ? "Run review again" : "Review saved documents"}
        </button>
      </div>
      <p className="mt-2 text-slate-600">
        {financeScope
          ? "Compare imported bank movements with saved Finance evidence and look for ledger payments that lack a statement match. Findings are for your review."
          : "Compare this month’s EUR movements by bank payment date with invoices and receipts already saved in Epoch Journeys. Results are for your review."}
      </p>
      <div aria-live="polite">
        {error && <p className="mt-3 text-amber-900">{error}</p>}
        {review && (
          <div className="mt-3 space-y-3 text-slate-700">
            <p>
              {review.documentCount} saved month document(s), {review.originalsChecked} original file(s) checked.

            </p>
            {!review.movementCount && (
              <p className="text-amber-900">
                {financeScope && review.statementCount
                  ? "No eligible imported movements were found for this month."
                  : `Import ${financeScope ? "bank" : "EUR bank"} movements for this month to compare payments with saved documents.`}
              </p>
            )}
            {review.statementsWithoutMovements.length > 0 && <div className="rounded-lg bg-amber-50 p-3 text-amber-900">
              <p className="font-semibold">Statements on file with no imported movements this month</p>
              <ul className="mt-1 space-y-1">
                {review.statementsWithoutMovements.map(({ id, account, currency }) => <li key={id}>
                  <a className="underline" href={`/admin/finance/bank-statements/${encodeURIComponent(id)}`}>{account} · {currency}</a>
                </li>)}
              </ul>
            </div>}
            {review.originalReviewLimited && <p>Some originals were outside this review’s file or time limits.</p>}
            {review.unavailableOriginals.length > 0 && (
              <details className="rounded-lg border border-amber-200 p-3">
                <summary className="cursor-pointer font-semibold text-amber-900">
                  {review.unavailableOriginals.length} original file(s) need manual review
                </summary>
                <ul className="mt-3 space-y-2">
                  {review.unavailableOriginals.map((document) => (
                    <li key={document.id}><DocumentEvidence document={document} /></li>
                  ))}
                </ul>
              </details>
            )}
            {review.limited && <p className="text-amber-900">This period exceeded the review size limit. The findings cover only the records checked.</p>}
            {review.movementCount > 0 && (
              <details open className="rounded-lg border border-slate-200 p-3">
                <summary className="cursor-pointer font-semibold">
                  {review.linkedCount} recorded link(s), {review.possibleCount} possible match(es), {review.withoutDocumentCount} with no document found
                  {financeScope && ` · ${review.rows.filter((row) => row.evidenceGap).length} evidence check(s)`}
                </summary>
                <ul className="mt-3 max-h-[32rem] space-y-3 overflow-y-auto">
                  {review.rows.map((row) => (
                    <li key={row.id} className="rounded-lg border border-slate-200 p-3">
                      <div className="flex flex-wrap justify-between gap-2">
                        <p className="min-w-0 break-words font-medium">
                          {row.date} · {row.direction === "OUT" ? "Paid" : "Received"}{" "}
                          {new Intl.NumberFormat("en-GB", { style: "currency", currency: row.currency }).format(row.amount)} · {row.description}
                        </p>
                        <a href={`/admin/finance/bank-statements/${encodeURIComponent(row.statementId)}`}
                          className="font-semibold text-[#8B0000] underline">View statement</a>
                      </div>
                      <p className={row.status === "linked" ? "text-emerald-800" : "text-amber-900"}>
                        {matchLabels[row.status]}{row.matchCount > 1 ? ` (${row.matchCount} documents)` : ""}
                      </p>
                      {row.evidenceGap && <p className="text-amber-900">
                        {row.evidenceGap} {row.recordHref && <a href={row.recordHref} className="underline">Open record</a>}
                      </p>}
                      {row.recordedMatchMismatch && <p className="text-amber-900">The recorded ledger link disagrees with this movement.</p>}
                      {row.documents.length > 0 && (
                        <ul className="mt-2 space-y-2 border-l border-slate-200 pl-3">
                          {row.documents.map((document) => (
                            <li key={document.id}><DocumentEvidence document={document} /></li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {review.coverage?.limited && <p className="text-amber-900">Only the first 500 ledger entries were checked.</p>}
            {!!review.coverage?.gaps.length && (
              <details open className="rounded-lg border border-slate-200 p-3">
                <summary className="cursor-pointer font-semibold">
                  {review.coverage.gaps.length} posted ledger movement(s) without a verified statement match
                </summary>
                <ul className="mt-3 max-h-[24rem] space-y-2 overflow-y-auto">
                  {review.coverage.gaps.map((entry) => <li key={entry.id} className="border-b border-slate-100 pb-2">
                    <p className="font-medium">{entry.date} · {entry.direction === "OUT" ? "Paid" : "Received"} {entry.currency} {entry.amount.toFixed(2)} · {entry.description}</p>
                    <p className="text-amber-900">{entry.finding}</p>
                    <a href={`/admin/finance/bank-accounts/${encodeURIComponent(entry.bankAccountId)}`} className="text-[#8B0000] underline">{entry.account}</a>
                  </li>)}
                </ul>
              </details>
            )}
            {(review.movementCount > 0 || financeScope) && review.awaitingPayment.length > 0 && (
              <details className="rounded-lg border border-slate-200 p-3">
                <summary className="cursor-pointer font-semibold">
                  {review.awaitingPayment.length} saved invoice or receipt record(s) without a match in these movements
                </summary>
                {financeScope && <p className="mt-1 text-xs text-slate-600">These records may be unpaid or paid in another period.</p>}
                <ul className="mt-3 max-h-[24rem] space-y-2 overflow-y-auto">
                  {review.awaitingPayment.map((document) => (
                    <li key={document.id} className="border-b border-slate-100 pb-2"><DocumentEvidence document={document} /></li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
