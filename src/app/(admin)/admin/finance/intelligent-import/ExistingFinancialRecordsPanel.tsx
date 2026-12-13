"use client";

import { useEffect, useRef, useState } from "react";
import type { ExistingFinancialRecordReview } from "@/lib/epoch-ai/finance/existingFinancialRecords";

type Money = {
  amount?: string | null;
  currency?: string | null;
};

function cents(amount?: string | null) {
  const value = amount?.trim() ?? "";

  if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) return null;

  return Math.round(Number(value) * 100);
}

function currencyKey(value?: string | null) {
  return (value ?? "").trim().toUpperCase();
}

function money(amount?: string | null, currency?: string | null) {
  const value = cents(amount);
  const code = currencyKey(currency);

  if (value === null || !/^[A-Z]{3}$/.test(code)) {
    return "Not established";
  }

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: code,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(value / 100);
}

function difference(first: Money, second: Money) {
  const a = cents(first.amount);
  const b = cents(second.amount);
  const currency = currencyKey(first.currency);

  if (
    a === null ||
    b === null ||
    !/^[A-Z]{3}$/.test(currency) ||
    currency !== currencyKey(second.currency)
  ) return null;

  return money(
    (Math.abs(b - a) / 100).toFixed(2),
    currency
  );
}

export function FinancialAmountSummary({
  first,
  second
}: {
  first: Money & { name: string };
  second: Money & { name: string };
}) {
  const delta = difference(first, second);

  return (
    <div className="my-3 space-y-3 rounded-xl border bg-white p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { ...first, label: "First document" },
          { ...second, label: "Second document" }
        ].map(item => (
          <div key={item.label} className="rounded-lg border p-3">
            <p className="text-xs text-slate-500">{item.label}</p>
            <p className="break-all text-sm">{item.name}</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">
              {money(item.amount, item.currency)}
            </p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <span className="text-sm">Absolute amount difference</span>
        <strong className="text-lg tabular-nums">
          {delta ?? "Not comparable"}
        </strong>
      </div>
      <p className="text-xs text-slate-600">
        Amount comparison only. Matching amounts do not establish
        duplicate liability or payment.
      </p>
    </div>
  );
}

type Props = {
  draft: Record<string, string>;
  entityLabel: string;
  sha256?: string;
  onRetainNext?: () => void;
};

type SearchResult = {
  snapshot: string;
  data: ExistingFinancialRecordReview;
};

function supplierStatus(value: boolean | null) {
  return value === true ? "Supplier name matches"
    : value === false ? "Supplier name differs"
    : "Supplier identity not established";
}

function RecordLink({
  href,
  children
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <a
      className="break-all font-medium text-[#8B0000] underline"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  );
}

export default function ExistingFinancialRecordsPanel({
  draft,
  entityLabel,
  sha256,
  onRetainNext
}: Props) {
  const [result, setResult] = useState<SearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const request = useRef<AbortController | null>(null);

  const snapshot = JSON.stringify([draft, entityLabel, sha256]);
  const stale = Boolean(result && result.snapshot !== snapshot);
  const data = result && !stale ? result.data : null;

  const reference = (draft.invoiceNumber ?? "").trim();

  const validReference =
    reference.length <= 150 &&
    /[\p{L}\p{N}]/u.test(reference);

  useEffect(() => {
    return () => request.current?.abort();
  }, []);

  async function search() {
    if (busy || request.current || !validReference) return;

    const controller = new AbortController();

    request.current = controller;
    setBusy(true);
    setError("");
    setResult(null);

    try {
      const response = await fetch(
        "/api/admin/epoch-ai/finance/existing-records",
        {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            invoiceNumber: reference,
            supplierName: draft.supplierName ?? "",
            sha256
          })
        }
      );

      const body = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof body?.error === "string"
            ? body.error
            : "Financial record search failed."
        );
      }

      if (
        body?.automaticAction !== false ||
        body?.entityScopeVerified !== false ||
        !Array.isArray(body.payables) ||
        !Array.isArray(body.expenses) ||
        !Array.isArray(body.documents) ||
        !Array.isArray(body.sales) ||
        !Array.isArray(body.limitations) ||
        !body.truncated
      ) {
        throw new Error("Invalid financial search response.");
      }

      if (!controller.signal.aborted) {
        setResult({ snapshot, data: body });
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(
          err instanceof Error
            ? err.message
            : "Financial record search failed."
        );
      }
    } finally {
      if (request.current === controller) {
        request.current = null;

        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  const count = data
    ? data.payables.length + data.expenses.length +
      data.documents.length + data.sales.length
    : 0;

  const incoming = {
    amount: draft.invoiceTotal,
    currency: draft.currency
  };

  return (
    <section className="space-y-4 rounded-xl border bg-slate-50 p-4 text-sm">
      <h3 className="text-lg font-semibold">
        Existing Financial Record Review
      </h3>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="text-xs text-slate-500">Incoming invoice</p>
          <p className="text-2xl font-semibold tabular-nums">
            {money(incoming.amount, incoming.currency)}
          </p>
        </div>
        <div>
          <p className="font-medium">{draft.supplierName || "Unknown supplier"}</p>
          <p className="break-all">{reference || "Missing invoice reference"}</p>
          <p className="text-xs text-slate-500">
            {entityLabel || "No entity label"} - ownership not verified
          </p>
        </div>
      </div>

      <p className="text-slate-600">
        Search existing Epoch records using the current invoice
        reference, supplier name and optional file fingerprint.
        No document is sent to OpenAI by this search.
      </p>

      <button
        type="button"
        disabled={busy || !validReference}
        onClick={search}
        className="rounded-lg bg-[#8B0000] px-4 py-2 font-medium text-white disabled:bg-slate-300 disabled:text-slate-600"
      >
        {busy ? "Searching..." : "Search Existing Financial Records"}
      </button>

      {!validReference && (
        <p>Enter a valid invoice reference before searching.</p>
      )}

      {error && <p role="alert" className="text-red-800">{error}</p>}

      {stale && (
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3">
          Invoice details have changed. Previous search results
          are hidden. Search again to review the current draft.
        </p>
      )}

      {data && (
        <div className="space-y-4" aria-live="polite">
          <div className="rounded-lg border bg-white p-3">
            <strong className="text-base">
              {count ? "Existing record candidates found" : "No matching records returned"}
            </strong>
            <p>{count} candidate records across four sources.</p>
            <p className="text-xs text-slate-600">
              Record count is not an expense count.
              No match does not prove that an invoice is new.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ["Payables", data.payables.length],
              ["Expenses", data.expenses.length],
              ["Documents", data.documents.length],
              ["Sales", data.sales.length]
            ].map(([label, total]) => (
              <div key={label} className="rounded-lg border bg-white p-3">
                <p className="text-xs text-slate-500">{label}</p>
                <p className="text-xl font-semibold">{total}</p>
              </div>
            ))}
          </div>

          {Object.values(data.truncated).some(Boolean) && (
            <p className="rounded-lg border border-amber-300 bg-amber-50 p-3">
              Some results were truncated. The search is not exhaustive.
            </p>
          )}

          <div className="space-y-2">
            <h4 className="font-semibold">Supplier Payables</h4>

            {!data.payables.length && <p>No candidates.</p>}

            {data.payables.map(row => (
              <div key={row.id} className="space-y-1 rounded-lg border bg-white p-3">
                <RecordLink href={`/admin/supplier-payables/${encodeURIComponent(row.id)}`}>
                  {row.title}
                </RecordLink>
                <p>{row.supplierName ?? "Unknown supplier"}</p>
                <p>{supplierStatus(row.supplierNameMatches)}</p>
                <p>Reference: {row.invoiceNumber ?? "-"}</p>
                <p>Date: {row.invoiceDate ?? "-"}</p>
                <p>Document type: {row.documentType}</p>
                <p className="text-lg font-semibold tabular-nums">
                  {money(row.approvedAmount, row.currency)}
                </p>
                <p>Recorded approval: {row.approvalStatus}</p>
                <p>Recorded payment status: {row.recordedPaymentStatus}</p>
                {row.cancelled && <p className="font-medium">Cancelled record</p>}
                <p className="text-xs text-slate-600">
                  Approved payable amount, not necessarily the original invoice total.
                </p>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <h4 className="font-semibold">Recorded Expenses</h4>

            {!data.expenses.length && <p>No candidates.</p>}

            {data.expenses.map(row => (
              <div key={row.id} className="space-y-1 rounded-lg border bg-white p-3">
                <RecordLink href={`/admin/finance/expenses/${encodeURIComponent(row.id)}`}>
                  {row.title}
                </RecordLink>
                <p>{row.supplierName ?? "Unknown supplier"}</p>
                <p>{supplierStatus(row.supplierNameMatches)}</p>
                <p>Reference: {row.invoiceNumber ?? "-"}</p>
                <p>Invoice date: {row.invoiceDate ?? "-"}</p>
                <p className="text-lg font-semibold tabular-nums">
                  {money(row.recordedAmount, row.currency)}
                </p>
                <p>Recorded approval: {row.approvalStatus}</p>
                <p>Recorded payment status: {row.recordedPaymentStatus}</p>
                <p className="text-xs text-slate-600">
                  Recorded expense amount, not necessarily the original invoice total.
                </p>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <h4 className="font-semibold">Archived Finance Documents</h4>

            {!data.documents.length && <p>No candidates.</p>}

            {data.documents.map(row => (
              <div key={row.id} className="space-y-1 rounded-lg border bg-white p-3">
                <RecordLink href={`/api/admin/finance/documents/${encodeURIComponent(row.id)}/download`}>
                  {row.title}
                </RecordLink>
                <p className="break-all">{row.originalFileName}</p>
                <p>Type: {row.type}</p>
                <p>Reference: {row.referenceNumber ?? "-"}</p>
                <p>Date: {row.documentDate ?? "-"}</p>
                <p>{supplierStatus(row.supplierNameMatches)}</p>

                {row.storedFingerprintTagMatches && (
                  <p className="font-medium">
                    Stored fingerprint tag matches
                  </p>
                )}

                {row.expenseId && (
                  <p>
                    <RecordLink href={`/admin/finance/expenses/${encodeURIComponent(row.expenseId)}`}>
                      Linked expense
                    </RecordLink>
                  </p>
                )}

                {row.supplierPayableId && (
                  <p>
                    <RecordLink href={`/admin/supplier-payables/${encodeURIComponent(row.supplierPayableId)}`}>
                      Linked supplier payable
                    </RecordLink>
                  </p>
                )}

                {row.salesDocumentId && (
                  <p>
                    <RecordLink href={`/admin/finance/sales-documents/${encodeURIComponent(row.salesDocumentId)}`}>
                      Linked sales document
                    </RecordLink>
                  </p>
                )}

                {row.supplierPayablePaymentId && (
                  <p>Linked to a recorded supplier payment.</p>
                )}
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <h4 className="font-semibold">Sales Documents - Separate Income Review</h4>

            {!data.sales.length && <p>No candidates.</p>}

            {data.sales.map(row => (
              <div key={row.id} className="space-y-1 rounded-lg border bg-white p-3">
                <RecordLink href={`/admin/finance/sales-documents/${encodeURIComponent(row.id)}`}>
                  {row.documentNumber ?? "Sales document"}
                </RecordLink>
                <p>Type: {row.type}</p>
                <p>Status: {row.status}</p>
                <p>Date: {row.issueDate ?? "-"}</p>
                <p className="font-semibold tabular-nums">
                  {money(row.totalAmount, row.currency)}
                </p>
                <p>Do not combine this record with purchase obligations.</p>
              </div>
            ))}
          </div>

          <div className="rounded-lg border bg-white p-3">
            <strong>Administrator review required</strong>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-600">
              {data.limitations.map(item => <li key={item}>{item}</li>)}
            </ul>
          </div>
        </div>
      )}

      {onRetainNext && (
        <div className="space-y-3 border-t pt-4">
          <h4 className="font-semibold text-[#001F3F]">
            Continue to Second Invoice
          </h4>

          <p className="text-sm text-slate-600">
            {data && !busy
              ? "Search completed. Review the results before continuing."
              : "Complete the existing financial record search before continuing."}
          </p>

          <button
            type="button"
            disabled={busy || !data || !validReference}
            onClick={() => {
              if (!busy && data && validReference) {
                onRetainNext();
              }
            }}
            className="rounded-lg bg-[#8B0000] px-4 py-2 font-medium text-white disabled:bg-slate-300 disabled:text-slate-600"
          >
            Retain Draft and Select Next Invoice
          </button>

          <p className="text-xs text-slate-500">
            This retains the draft for comparison only.
            It does not approve or create an accounting record.
          </p>
        </div>
      )}
    </section>
  );
}