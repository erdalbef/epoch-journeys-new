"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useId, useState } from "react";

import { accountingCategoryLabels } from "@/lib/accounting/financeDocumentRouting";
import type { searchSavedFinanceDocuments } from "@/lib/epoch-ai/finance/financeDocumentInput";

export type SavedFinanceDocument = Awaited<ReturnType<typeof searchSavedFinanceDocuments>>[number];

export default function SavedFinanceDocumentPicker({
  selected,
  onSelect,
  disabled,
}: {
  selected: SavedFinanceDocument | null;
  onSelect: (document: SavedFinanceDocument | null) => void;
  disabled: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SavedFinanceDocument[] | null>(null);
  const [error, setError] = useState("");
  const [searching, setSearching] = useState(false);

  async function search() {
    setSearching(true);
    setError("");
    setResults(null);
    try {
      const response = await fetch(`/api/admin/epoch-ai/finance/documents?${new URLSearchParams({ q: query.trim() })}`, {
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok || !Array.isArray(body.results)) throw new Error("Saved Finance documents could not be listed.");
      setResults(body.results);
    } catch {
      setError("Saved Finance documents could not be listed. Try again.");
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="space-y-2 text-sm">
      <label htmlFor={id} className="block font-medium">Find a saved Finance document</label>
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void search(); }}>
        <input id={id} value={query} onChange={(event) => { setQuery(event.target.value); setResults(null); }}
          placeholder="Title, filename or reference" disabled={disabled || searching} maxLength={150}
          className="min-w-0 flex-1 rounded-lg border px-2 py-1.5" />
        <button type="submit" disabled={disabled || searching}
          className={actionButtonClass("review")}>
          {searching ? "Searching…" : "Find"}
        </button>
      </form>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      {results?.length === 0 && <p role="status">No saved documents found.</p>}
      {!!results?.length && (
        <ul className="max-h-52 space-y-1 overflow-auto rounded-lg border p-1">
          {results.map((item) => (
            <li key={item.id}>
              <button type="button" disabled={disabled} onClick={() => { onSelect(item); setResults(null); }}
                className="block w-full rounded p-2 text-left hover:bg-slate-100 disabled:opacity-50">
                <span className="block break-words font-medium">{item.title}</span>
                <span className="block break-words text-xs text-slate-600">
                  {[item.referenceNumber, item.accountingCategory && accountingCategoryLabels[item.accountingCategory],
                    item.accountingPeriod && `${item.accountingPeriod.year}-${String(item.accountingPeriod.month).padStart(2, "0")}`,
                  ].filter(Boolean).join(" · ") || item.originalFileName}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50 p-2">
        <a href={`/api/admin/finance/documents/${encodeURIComponent(selected.id)}/download`} className="break-all font-medium underline">{selected.title}</a>
        <button type="button" disabled={disabled} onClick={() => onSelect(null)} className={actionButtonClass("secondary")}>Remove</button>
      </div>}
    </div>
  );
}
