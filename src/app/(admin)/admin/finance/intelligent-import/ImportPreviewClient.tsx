"use client";

import { useRef as useNextInvoiceRef } from "react";

import { useState } from "react";
import InvoiceRecognitionPanel from "./InvoiceRecognitionPanel";
import type {
  FinancialEvidence
} from "@/lib/epoch-ai/finance/financialDuplicate";
import {
  buildImportPreview,
  LIMITS,
  type Preview
} from "@/lib/epoch-ai/finance/importPreview";

const fmt = (n: number) =>
  (n / 1024 / 1024).toFixed(2) + " MiB";

export default function ImportPreviewClient() {
  const nextInvoicePicker = useNextInvoiceRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [entity, setEntity] = useState("");
  const [result, setResult] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [proofFilter, setProofFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [referenceEvidence, setReferenceEvidence] =
    useState<FinancialEvidence | null>(null);

  function resetPreview() {
    setResult(null);
    setError("");
    setProofFilter("");
    setTypeFilter("");
    setStatusFilter("");
  }

  function addFiles(added: File[]) {
    const next = [...files, ...added];

    if (
      next.length > LIMITS.files ||
      next.reduce((sum, file) => sum + file.size, 0) >
        LIMITS.selectedBytes
    ) {
      setError("The selection exceeds the batch limits.");
      return;
    }

    setFiles(next);
    resetPreview();
  }

  function removeCurrentInvoice() {
    if (busy || !referenceEvidence || files.length !== 1) return;

    setFiles([]);
    resetPreview();

    const picker = nextInvoicePicker.current;
    if (picker && !picker.disabled) {
      picker.value = "";
      picker.scrollIntoView({ block: "center" });
      picker.click();
    }
  }

  async function scan() {
    setBusy(true);
    resetPreview();

    try {
      setResult(await buildImportPreview(files, setProgress));
    } catch (e) {
      setError(e instanceof Error
        ? e.message
        : "Unable to inspect selection.");
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  function download() {
    if (!result) return;

    const data = {
      version: 1,
      entityLabel: entity.trim(),
      createdAt: new Date().toISOString(),
      scope: "browser-local preview only; no existing-record check or financial posting",
      ...result
    };

    const url = URL.createObjectURL(new Blob(
      [JSON.stringify(data, null, 2)],
      { type: "application/json" }
    ));

    const a = document.createElement("a");
    a.href = url;
    a.download = "epoch-finance-import-preview.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const rows = result?.rows ?? [];
  const ready = rows.filter(r => r.status === "ready").length;
  const dup = rows.filter(r => r.status === "duplicate").length;
  const kinds = Array.from(new Set(rows.map(r => r.kind))).sort();

  const proofByHash = new Map<string, Set<string>>();

  for (const row of rows) {
    if (!row.sha256 || !row.proofCode) continue;

    const codes = proofByHash.get(row.sha256) ?? new Set<string>();
    codes.add(row.proofCode);
    proofByHash.set(row.sha256, codes);
  }

  const visible = rows.filter(r =>
    (!proofFilter ||
      r.proofCode.toUpperCase().includes(
        proofFilter.trim().toUpperCase()
      )) &&
    (!typeFilter || r.kind === typeFilter) &&
    (!statusFilter || r.status === statusFilter)
  );

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
        <strong>Local document preview.</strong> Batch inspection
        takes place in this browser without uploading documents.
        Duplicate detection applies to the selected batch.
        File classifications are filename hints.
        AI Invoice Recognition is a separate, optional operation
        requiring explicit document transmission consent.
        Neither operation creates supplier or ledger records.
      </div>

      <div className="rounded-xl border p-4 space-y-3">
        <label className="block text-sm font-medium">
          Legal entity label (preview only)
          <input
            disabled={busy}
            className="mt-1 block w-full rounded-md border p-2"
            value={entity}
            onChange={e => {
              setEntity(e.target.value);
              resetPreview();
            }}
            placeholder="Epoch Journeys OOD - Bulgaria"
          />
        </label>


    {referenceEvidence && (
      <div
        role="status"
        className="rounded-lg border border-blue-200 bg-blue-50 p-3"
      >
        <h3 className="font-bold text-[#001F3F]">
          Step 2 - Select Second Invoice
        </h3>
        <p className="text-sm">
          First invoice retained: {referenceEvidence.invoiceNumber || referenceEvidence.originalFileName}
        </p>
        <p className="text-sm font-semibold">
          {referenceEvidence.currency} {referenceEvidence.invoiceTotal}
        </p>
        <p className="text-xs text-slate-600">
          Choose the second sample invoice.
          If you cancel the file window, use Choose Files again.
        </p>
      </div>
    )}
    <label className="block text-sm font-medium">
          Add More Documents
          <input ref={nextInvoicePicker}
            disabled={busy}
            className="mt-1 block w-full rounded-md border p-2"
            type="file"
            multiple
            accept=".zip,.pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.txt,.csv"
            onChange={e => {
              addFiles(Array.from(e.target.files ?? []));
              e.currentTarget.value = "";
            }}
          />
        </label>

        <p className="text-sm text-slate-600">
          Add documents individually or in batches.
          Previous selections are retained.
        </p>

        <p className="text-sm font-semibold">
          {files.length} selected files -
          {" "}{fmt(files.reduce((s, f) => s + f.size, 0))}
        </p>

        {files.length > 0 && (
          <div className="max-h-64 overflow-y-auto rounded-lg border">
            {files.map((file, i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-3 border-b p-2 text-sm"
              >
                <div className="min-w-0 break-all">
                  {file.name}
                  <span className="ml-2 text-xs text-slate-500">
                    {fmt(file.size)}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  className="rounded border px-2 py-1 text-[#8B0000] disabled:opacity-50"
                  onClick={() => {
                    setFiles(prev => prev.filter((_, j) => j !== i));
                    resetPreview();
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}

        <p className="text-xs text-slate-500">
          Limits: 128 MiB selected, 500 documents,
          20 MiB per document. No nested ZIPs.
        </p>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={busy || !files.length || !entity.trim()}
            onClick={scan}
            className="rounded-xl bg-[#8B0000] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? "Inspecting..." : "Analyze document batch (preview)"}
          </button>

          <button
            type="button"
            disabled={busy || (!files.length && !referenceEvidence)}
            className="rounded-xl border px-4 py-2 text-sm disabled:opacity-50"
            onClick={() => {
              setFiles([]);
              setReferenceEvidence(null);
              resetPreview();
            }}
          >
            Clear Batch
          </button>
        </div>

        {busy && (
          <p role="status" className="break-all text-sm">{progress}</p>
        )}

        {error && (
          <p role="alert" className="text-red-700">{error}</p>
        )}
      </div>

      <div className="space-y-3 rounded-xl border p-4">
        <h2 className="font-bold text-[#001F3F]">
          Intelligent Financial Duplicate Review
        </h2>

        {referenceEvidence ? (
          <>
            <p className="text-sm font-medium">
              First invoice retained for comparison
            </p>
            <div className="space-y-1 break-all rounded-lg bg-slate-50 p-3 text-sm">
              <p>{referenceEvidence.originalFileName}</p>
              <p>Proof code: {referenceEvidence.proofCode || "-"}</p>
              <p>{referenceEvidence.supplierName || "Supplier not established"}</p>
              <p>Reference: {referenceEvidence.invoiceNumber || "-"}</p>
              <p>
                {referenceEvidence.currency} {referenceEvidence.invoiceTotal}
              </p>
              <p>Entity label: {referenceEvidence.entityLabel || "-"}</p>
            </div>
            <p className="text-sm text-slate-600">
              Add and analyze a second sample invoice to compare it
              with this retained draft.
            </p>
            <button
              type="button"
              disabled={busy}
              className="rounded-lg border px-3 py-2 text-sm"
              onClick={() => setReferenceEvidence(null)}
            >
              Clear retained comparison
            </button>
          </>
        ) : (
          <p className="text-sm text-slate-600">
            Read one sample invoice, retain its reviewed draft,
            and then analyze a second invoice for comparison.
          </p>
        )}

        <p className="text-xs text-slate-500">
          Comparison drafts are temporary browser state.
          Clear Batch or leaving this page removes the comparison.
          Original files are not deleted or renamed.
        </p>
      </div>

      {result &&
        files.length === 1 &&
        rows.length === 1 &&
        rows[0].status === "ready" &&
        result.errors.length === 0 &&
        /\.(pdf|jpe?g|png|webp)$/i.test(files[0].name) && (
          <InvoiceRecognitionPanel
            onRemoveCurrent={removeCurrentInvoice}
            key={rows[0].sha256}
            file={files[0]}
            proofCode={rows[0].proofCode}
            entityLabel={entity.trim()}
            sha256={rows[0].sha256}
            referenceEvidence={referenceEvidence}
            onCapture={evidence => {
              setReferenceEvidence({ ...evidence });
              setFiles([]);
              resetPreview();

    const nextPicker = nextInvoicePicker.current;
    if (nextPicker && !nextPicker.disabled) {
      nextPicker.value = "";
      nextPicker.scrollIntoView({ block: "center" });
      nextPicker.click();
    }
}}
          />
      )}

      {result && (
        <div className="space-y-4 rounded-xl border p-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ["Files inspected", rows.length],
              ["Unique ready files", ready],
              ["Exact duplicates", dup],
              ["Skipped / errors",
                rows.length - ready - dup + result.errors.length]
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg bg-slate-50 p-3">
                <p className="text-xs text-slate-600">{label}</p>
                <p className="text-xl font-semibold">{value}</p>
              </div>
            ))}
          </div>

          {result.errors.length > 0 && (
            <div role="alert" className="rounded-md bg-amber-50 p-3 text-sm">
              <strong>Incomplete preview - review errors.</strong>
              <ul className="list-disc pl-5">
                {result.errors.map((e, i) => (
                  <li key={i} className="break-all">{e}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-3 md:grid-cols-3">
            <label className="text-sm">
              Proof code
              <input
                className="mt-1 block w-full rounded border p-2"
                value={proofFilter}
                placeholder="D002, P43, W029..."
                onChange={e => setProofFilter(e.target.value)}
              />
            </label>

            <label className="text-sm">
              Document type
              <select
                className="mt-1 block w-full rounded border p-2"
                value={typeFilter}
                onChange={e => setTypeFilter(e.target.value)}
              >
                <option value="">All types</option>
                {kinds.map(kind => (
                  <option key={kind} value={kind}>{kind}</option>
                ))}
              </select>
            </label>

            <label className="text-sm">
              Review status
              <select
                className="mt-1 block w-full rounded border p-2"
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
              >
                <option value="">All statuses</option>
                <option value="ready">Ready</option>
                <option value="duplicate">Exact duplicate</option>
                <option value="unsupported">Unsupported</option>
                <option value="empty">Empty</option>
              </select>
            </label>
          </div>

          <p className="text-sm text-slate-600">
            Showing {visible.length} of {rows.length} documents.
          </p>

          <button
            type="button"
            onClick={download}
            className="rounded-xl border px-4 py-2 text-sm font-medium"
          >
            Download complete preview manifest (JSON)
          </button>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b bg-slate-50">
                  <th className="p-2">Source / document</th>
                  <th className="p-2">Proof code</th>
                  <th className="p-2">File hint</th>
                  <th className="p-2">Size</th>
                  <th className="p-2">Review status</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r, i) => {
                  const related = Array.from(
                    proofByHash.get(r.sha256) ?? []
                  ).filter(code => code !== r.proofCode);

                  return (
                    <tr key={i} className="border-b align-top">
                      <td className="max-w-sm break-all p-2">
                        <div>{r.path}</div>
                        <div className="text-xs text-slate-500">
                          {r.source}
                        </div>
                      </td>

                      <td className="p-2">
                        {r.proofCode || "-"}
                        {related.length > 0 && (
                          <div className="text-xs text-slate-500">
                            Related: {related.join(", ")}
                          </div>
                        )}
                      </td>

                      <td className="p-2">{r.kind}</td>
                      <td className="whitespace-nowrap p-2">
                        {fmt(r.bytes)}
                      </td>

                      <td className="max-w-xs break-all p-2">
                        {r.status === "ready"
                          ? "Ready for further review"
                          : r.status === "duplicate"
                          ? "Exact duplicate in batch"
                          : r.status}

                        {r.duplicateOf && (
                          <div className="text-xs text-slate-500">
                            Primary: {r.duplicateOf}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}