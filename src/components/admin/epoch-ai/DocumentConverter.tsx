"use client";

import { useState, type FormEvent } from "react";
import { FileDown, Loader2 } from "lucide-react";

import {
  conversionTargets, formatLabels, isConversionSource, MAX_CONVERSION_BYTES, type ConversionTarget,
} from "@/lib/documents/conversionFormats";

export default function DocumentConverter() {
  const [file, setFile] = useState<File | null>(null);
  const [target, setTarget] = useState<ConversionTarget>("docx");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [downloaded, setDownloaded] = useState("");

  const extension = file?.name.split(".").pop()?.toLowerCase() ?? "";
  const targets = isConversionSource(extension) ? conversionTargets[extension] : [];

  async function handleConvert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !isConversionSource(extension) || busy) return;
    setBusy(true);
    setDownloaded("");
    setError("");
    try {
      const response = await fetch(`/api/admin/epoch-ai/convert-document?from=${extension}&to=${target}`, {
        method: "POST",
        body: file,
        headers: { "Content-Type": "application/octet-stream" },
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(data?.error ?? "Unable to convert this document.");
      }

      const result = await response.blob();
      const url = URL.createObjectURL(result);
      const name = `${file.name.replace(/\.[^.]+$/, "")}.${target}`;
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setDownloaded(name);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to convert this document.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-bold text-[#001F3F]">
        <FileDown className="h-4 w-4" /> Convert document
      </h2>
      <p className="mb-3 text-xs leading-relaxed text-slate-600">
        Convert a text-readable PDF to Word or Excel, or a Word or Excel file to PDF. Up to 4 MB.
      </p>
      <form onSubmit={handleConvert} className="space-y-3">
        <input type="file" accept=".pdf,.docx,.xlsx,.xls" aria-label="Document to convert" disabled={busy}
          className="block w-full text-xs text-slate-700 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:font-semibold"
          onChange={(event) => {
            const selected = event.target.files?.[0] ?? null;
            const format = selected?.name.split(".").pop()?.toLowerCase() ?? "";
            setError("");
            setDownloaded("");
            setFile(null);
            if (!selected) return;
            if (!isConversionSource(format)) setError("Choose a PDF, DOCX, XLSX or XLS file.");
            else if (!selected.size || selected.size > MAX_CONVERSION_BYTES) setError("Choose a nonempty file up to 4 MB.");
            else {
              setFile(selected);
              setTarget(conversionTargets[format][0]);
            }
          }} />
        {file && (
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Output format" value={target} disabled={busy}
              onChange={(event) => setTarget(event.target.value as ConversionTarget)}
              className="rounded-lg border border-slate-300 px-2 py-2 text-xs">
              {targets.map((format) => <option key={format} value={format}>{formatLabels[format]}</option>)}
            </select>
            <button type="submit" disabled={busy}
              className="inline-flex items-center gap-1 rounded-lg bg-[#001F3F] px-3 py-2 text-xs font-semibold text-white disabled:opacity-60">
              {busy && <Loader2 className="h-3 w-3 animate-spin" />}
              {busy ? "Converting…" : "Convert and download"}
            </button>
          </div>
        )}
        {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
        {downloaded && <p role="status" className="break-all text-xs text-emerald-800">Download started for {downloaded}.</p>}
      </form>
      <p className="mt-3 text-xs text-slate-600">Conversion preserves readable text and cells. Check the layout and tables before sharing.</p>
    </section>
  );
}
