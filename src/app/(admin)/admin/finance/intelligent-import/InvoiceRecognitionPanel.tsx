"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useEffect, useRef, useState } from "react";
import SupplierCrmReviewPanel from "./SupplierCrmReviewPanel";
import ExistingFinancialRecordsPanel, {
  FinancialAmountSummary
} from "./ExistingFinancialRecordsPanel";
import {
  compareFinancialEvidence,
  type FinancialEvidence
} from "@/lib/epoch-ai/finance/financialDuplicate";
import {
  proposeDocumentName,
  documentTypeLabels,
  purposeLabels
} from "@/lib/epoch-ai/finance/documentNaming";

const fields = [
  ["supplierName", "Supplier name"],
  ["invoiceNumber", "Invoice number"],
  ["invoiceDate", "Invoice date"],
  ["dueDate", "Due date"],
  ["documentType", "Document type"],
  ["invoiceTotal", "Invoice total"],
  ["currency", "Currency"],
  ["purpose", "Expense purpose"],
  ["serviceDescription", "Service description"],
  ["evidence", "Document evidence"]
] as const;

type Draft = Record<string, string>;

export type ReviewDraft = {
  original: Draft;
  draft: Draft;
  duplicates: string[];
};

type Props = {
  saved?: ReviewDraft;
  onDraft: (value: ReviewDraft) => void;
  onReading: (active: boolean) => void;
  file: File;
  proofCode: string;
  entityLabel: string;
  sha256: string;
  referenceEvidence: FinancialEvidence | null;
  onCapture: (evidence: FinancialEvidence) => void;
  onRemoveCurrent: () => void;
};

export default function InvoiceRecognitionPanel({
  file,
  proofCode,
  entityLabel,
  sha256,
  referenceEvidence,
  onCapture,
  onRemoveCurrent,
  saved,
  onDraft,
  onReading
}: Props) {
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const original = saved?.original ?? null;
  const draft = saved?.draft ?? null;
  const duplicates = saved?.duplicates ?? [];
  function edit(key: string, value: string) {
    if (saved) onDraft({ ...saved, draft: { ...saved.draft, [key]: value } });
  }

  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => request.current?.abort();
  }, []);

  const tooLarge = file.size > 4 * 1024 * 1024;

  const hasEdits = Boolean(
    draft && original &&
    fields.some(([key]) => draft[key] !== original[key])
  );

  const currentEvidence: FinancialEvidence | null = draft ? {
    originalFileName: file.name,
    sha256,
    proofCode,
    entityLabel,
    supplierName: draft.supplierName,
    invoiceNumber: draft.invoiceNumber,
    invoiceDate: draft.invoiceDate,
    documentType: draft.documentType,
    invoiceTotal: draft.invoiceTotal,
    currency: draft.currency
  } : null;

  const comparison = referenceEvidence && currentEvidence
    ? compareFinancialEvidence(referenceEvidence, currentEvidence)
    : null;

  const proposedName = draft ? proposeDocumentName({
    originalFileName: file.name,
    proofCode,
    supplierName: draft.supplierName,
    invoiceNumber: draft.invoiceNumber,
    invoiceDate: draft.invoiceDate,
    documentType: draft.documentType,
    invoiceTotal: draft.invoiceTotal,
    currency: draft.currency
  }) : null;

  async function analyze() {
    if (!consent || busy || request.current || tooLarge) return;

    if (hasEdits && !window.confirm("Replace your corrections if recognition succeeds?")) return;
    const controller = new AbortController();
    request.current = controller;

    setConsent(false);
    setBusy(true);
    setError("");
    onReading(true);

    try {
      const form = new FormData();
      form.append("file", file, file.name);

      const response = await fetch(
        "/api/admin/epoch-ai/finance/supplier-invoice-draft",
        {
          method: "POST",
          body: form,
          headers: { "X-Epoch-AI-Authorization": "confirmed" },
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof data?.error === "string"
            ? data.error
            : "Invoice recognition failed."
        );
      }

      if (!data?.draft || typeof data.draft !== "object") {
        throw new Error("No valid invoice draft was returned.");
      }

      const extracted: Draft = {};

      for (const [key] of fields) {
        extracted[key] =
          typeof data.draft[key] === "string"
            ? data.draft[key]
            : "";
      }

      if (controller.signal.aborted) return;

      const titles = Array.isArray(data.possibleDuplicates)
        ? data.possibleDuplicates
            .slice(0, 5)
            .map((item: { title?: unknown }) =>
              typeof item?.title === "string"
                ? item.title
                : "Existing supplier payable"
            )
        : [];
      onDraft({ original: extracted, draft: { ...extracted }, duplicates: titles });
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(
          e instanceof Error
            ? e.message
            : "Unable to analyze invoice."
        );
      }
    } finally {
      request.current = null;

      if (!controller.signal.aborted) {
        setBusy(false);
        onReading(false);
      }
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <header>
        <p className="text-xs font-bold uppercase tracking-widest text-[#8B0000]">
          Sample review
        </p>
        <h2 className="mt-2 text-xl font-bold text-[#001F3F]">
          AI Invoice Recognition
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          Review this file individually. Corrections stay in this tab until you clear the batch or leave the page.
        </p>
      </header>

      <div className="rounded-lg bg-slate-50 p-3 text-sm break-all">
        <p><strong>Document:</strong> {file.name}</p>
        <p><strong>Proof code:</strong> {proofCode || "-"}</p>
        <p><strong>Entity label:</strong> {entityLabel}</p>
        <p className="text-xs text-slate-500">
          The entity label is not a verified accounting entity.
        </p>
      </div>

      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
        Unlike local preview, AI recognition sends the selected
        invoice to the Epoch Journeys server and OpenAI for
        analysis. Use non-confidential sample documents during
        this pilot. No supplier or ledger record is created by
        this operation.
      </div>

      {tooLarge ? (
        <p role="alert" className="text-sm text-red-700">
          AI invoice recognition currently supports files up to 4 MiB.
        </p>
      ) : (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={consent}
            disabled={busy}
            onChange={e => setConsent(e.target.checked)}
          />
          I authorize sending this selected sample document
          to the AI provider for recognition.
        </label>
      )}

      <button
        type="button"
        disabled={!consent || busy || tooLarge}
        onClick={analyze}
        className={actionButtonClass("review")}
      >
        {busy ? "Reading invoice..." : "Read invoice with Epoch AI"}
      </button>

      {busy && (
        <p role="status" className="text-sm text-slate-600">
          Reading the document and preparing a review draft.
        </p>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}

      {draft && !busy && (
        <div className="space-y-4">
          <h3 className="font-bold text-[#001F3F]">
            Extracted invoice details - review required
          </h3>

          <div className="grid gap-3 md:grid-cols-2">
            {fields.map(([key, label]) => (
              <label key={key} className="block text-sm">
                {label}
                {key === "documentType" || key === "purpose" ? (
                  <select
                    className="mt-1 block w-full rounded-md border p-2"
                    value={draft[key] ?? ""}
                    disabled={busy}
                    onChange={e => {
                      const value = e.target.value;
                      edit(key, value);
                    }}
                  >
                    <option value="">Not established</option>
                    {Object.entries(
                      key === "documentType"
                        ? documentTypeLabels
                        : purposeLabels
                    ).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                ) : (
                <input
                  className="mt-1 block w-full rounded-md border p-2"
                  value={draft[key] ?? ""}
                  placeholder="Not established - review original"
                  disabled={busy}
                  onChange={e => {
                    const value = e.target.value;
                    edit(key, value);
                  }}
                />
                )}
              </label>
            ))}
          </div>

          <div className="space-y-3 rounded-lg border border-blue-200 bg-blue-50 p-4">
            <h3 className="font-bold text-[#001F3F]">
              Standardized Document Name
            </h3>

            <p className="text-sm break-all">
              <strong>Original filename:</strong> {file.name}
            </p>

            {proposedName?.filename ? (
              <div>
                <p className="text-xs font-medium text-slate-600">
                  Proposed filename
                </p>
                <p className="mt-1 select-all break-all font-medium text-sm">
                  {proposedName.filename}
                </p>
              </div>
            ) : (
              <ul className="list-disc pl-5 text-sm text-amber-800">
                {proposedName?.issues.map(issue => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}

            <p className="text-xs text-slate-600">
              The proposed name follows the current invoice draft.
              Original contents and references are unchanged.
              Naming approval, collision checks and permanent
              registration are not enabled in this preview.
            </p>
          </div>

          <div className="space-y-3 rounded-lg border p-4">
            <h3 className="font-bold text-[#001F3F]">
              Intelligent Financial Duplicate Review
            </h3>
              {referenceEvidence && (
                <FinancialAmountSummary
                  first={{
                    name: referenceEvidence.originalFileName,
                    amount: referenceEvidence.invoiceTotal,
                    currency: referenceEvidence.currency
                  }}
                  second={{
                    name: file.name,
                    amount: draft.invoiceTotal,
                    currency: draft.currency
                  }}
                />
              )}

            {comparison && referenceEvidence && currentEvidence ? (
              <>
                <p className={
                  comparison.status === "no-match"
                    ? "rounded-lg bg-slate-50 p-3 font-bold"
                    : "rounded-lg bg-amber-50 p-3 font-bold text-amber-900"
                }>
                  {comparison.label}
                </p>

                {comparison.status !== "no-match" && (
                  <div className="space-y-2 rounded-lg border border-amber-200 bg-white p-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onRemoveCurrent}
                      className={actionButtonClass("secondary")}
                    >
                      Remove from comparison
                    </button>
                    <p className="text-xs text-slate-600">
                      Remove this invoice from the current
                      comparison and choose another.
                      The first invoice will be retained.
                      No accounting record will be deleted.
                    </p>
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="p-2">Field</th>
                        <th className="p-2">First Invoice</th>
                        <th className="p-2">Second Invoice</th>
                      </tr>
                    </thead>
                    <tbody>
                      {([
                        ["Document", "originalFileName"],
                        ["Proof Code", "proofCode"],
                        ["Entity Label", "entityLabel"],
                        ["Supplier", "supplierName"],
                        ["Invoice Reference", "invoiceNumber"],
                        ["Invoice Date", "invoiceDate"],
                        ["Document Type", "documentType"],
                        ["Amount", "invoiceTotal"],
                        ["Currency", "currency"]
                      ] as const).map(([label, key]) => (
                        <tr key={key} className="border-b align-top">
                          <td className="p-2 font-medium">{label}</td>
                          <td className="p-2 break-all">
                            {key === "documentType"
                              ? documentTypeLabels[referenceEvidence[key] || ""] || "-"
                              : referenceEvidence[key] || "-"}
                          </td>
                          <td className="p-2 break-all">
                            {key === "documentType"
                              ? documentTypeLabels[currentEvidence[key] || ""] || "-"
                              : currentEvidence[key] || "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {comparison.reasons.map(reason => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>

                <p className="text-xs text-slate-600">
                  Comparison uses the retained first draft and the
                  current editable second draft. No-match is not
                  proof that an invoice is new. Supplier and legal
                  entity identities are not independently verified.
                  No financial records are created.
                </p>
              </>
            ) : (
              <>
                <p className="text-sm text-slate-600">
                  Retain the current editable draft as the first
                  invoice, then select another sample invoice.
                </p>
                <p className="text-sm font-medium text-slate-600">
    Complete the existing financial record review below
    before selecting the second invoice.
  </p>
              </>
            )}
          </div>

          <p className="text-sm">
            <strong>Payment status:</strong> Not verified
          </p>

          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer font-semibold text-blue-800">Supplier CRM, contracts and legal entity review</summary>
          <SupplierCrmReviewPanel
            key={"SupplierCrmReviewPanel:" + JSON.stringify([draft, entityLabel, sha256])}
            supplierName={draft.supplierName ?? ""}
          />
          </details>
          <ExistingFinancialRecordsPanel
            key={"ExistingFinancialRecordsPanel:" + JSON.stringify([draft, entityLabel, sha256])}
            draft={draft}
            entityLabel={entityLabel}
            sha256={sha256}
            onRetainNext={
              !referenceEvidence && currentEvidence
                ? () => onCapture(currentEvidence)
                : undefined
            }
          />
          <div className="rounded-lg border p-3 text-sm">
            <strong>Initial supplier payable search (original AI extraction only)</strong>

            {duplicates.length ? (
              <ul className="mt-2 list-disc pl-5">
                {duplicates.map((title, i) => (
                  <li key={i}>{title}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1">
                No match returned by the current invoice search.
                This is not proof that the invoice is new.
              </p>
            )}

            <p className="mt-2 text-xs text-slate-500">
              Search results are based on original AI extraction,
              not subsequent manual edits.
            </p>
          </div>

          <button
            type="button"
            disabled={busy || !hasEdits}
            className={actionButtonClass("attention")}
            onClick={() =>
              saved && onDraft({ ...saved, draft: { ...saved.original } })
            }
          >
            Restore Original AI Extraction
          </button>

          <p role="status" className="text-xs text-slate-600">
            {hasEdits
              ? "Manual corrections present."
              : "Current values match the original AI extraction."}
          </p>

          <p className="text-sm text-slate-600">
            Corrections remain in this browser session only.
            This draft is not saved or approved for accounting.
          </p>
        </div>
      )}
    </section>
  );
}