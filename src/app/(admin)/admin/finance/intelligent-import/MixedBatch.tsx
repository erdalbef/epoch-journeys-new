"use client";
import { useState, useEffect, useRef, type ReactNode } from "react";
import { actionButtonClass as button } from "@/components/shared/button/actionButtonStyles";
import {
  labels,
  canChoose,
  type Hint,
  type Kind,
} from "@/lib/epoch-ai/finance/mixedBatch";
import {
  openSample,
  type ReviewItem,
} from "@/lib/epoch-ai/finance/batchReview";
import type { Sample, proposal } from "@/lib/epoch-ai/finance/prepareImport";

type Row = {
  item: ReviewItem;
  hint: Hint;
  saved?: Sample;
  filed?: string;
  repeat: boolean;
  decision: ReturnType<typeof proposal> | undefined;
};
type Props = {
  rows: Row[];
  busy: boolean;
  chosen: string[];
  suggested: string[];
  change: (keys: string[]) => void;
  override: (key: string, kind: Kind | "") => void;
  review: (item: ReviewItem) => void;
  edit: (item: ReviewItem) => void;
  tools: () => void;
  children: ReactNode;
  invalid: boolean;
};
const filters = [
  "All",
  "Invoices",
  "Proofs",
  "Review separately",
  "Duplicates",
  "Filed",
] as const;
type Group = (typeof filters)[number];
function group(r: Row): Group {
  if (r.item.row.status === "duplicate") return "Duplicates";
  if (r.filed) return "Filed";
  if (r.item.reason || r.repeat) return "Review separately";
  if (r.hint.kind === "invoice") return "Invoices";
  if (r.hint.kind === "proof") return "Proofs";
  return "Review separately";
}
const explain: Record<Kind, string> = {
  invoice: "Check the issuer and billed company before analysis.",
  proof: "Look up a recorded payment. No AI upload.",
  statement: "Keep for separate bank reconciliation.",
  advance: "Check deposit or proforma terms separately.",
  credit: "Compare with the original invoice separately.",
  other: "Keep as supporting evidence.",
  duplicate: "Excluded from analysis and filing.",
  unknown: "Identify the document before continuing.",
  blocked: "Keep for manual review.",
};
export default function MixedBatch({
  rows,
  busy,
  chosen,
  suggested,
  change,
  override,
  review,
  edit,
  tools,
  children,
  invalid,
}: Props) {
  const [filter, setFilter] = useState<Group>("All");
  const [search, setSearch] = useState("");
  const visible = rows.filter(
    (r) =>
      (filter === "All" || group(r) === filter) &&
      [
        r.item.row.path,
        r.item.row.source,
        r.item.row.proofCode,
        r.saved?.draft.supplierName,
        r.saved?.draft.invoiceNumber,
      ]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase().trim()),
  );
  const shown = new Set(
    visible.filter((r) => !r.item.reason).map((r) => r.item.key),
  );
  const next = suggested.filter((key) => shown.has(key)).slice(0, 5);
  const count = (k: Group) =>
    k === "All" ? rows.length : rows.filter((r) => group(r) === k).length;
  const remaining = rows.filter(
    (r) => !!r.saved && !r.filed && !r.item.reason,
  ).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#001F3F]">Batch review</h2>
          <p className="mt-1 text-sm text-slate-600">
            {remaining} drafts to review · {count("Filed")} filed in this tab ·{" "}
            {count("Duplicates")} exact{" "}
            {count("Duplicates") === 1 ? "duplicate" : "duplicates"} excluded
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          className={button("secondary")}
          onClick={tools}
        >
          All tools
        </button>
      </div>
      <div className="flex flex-wrap gap-2" aria-label="Document categories">
        {filters.map((f) => (
          <button
            type="button"
            key={f}
            aria-pressed={filter === f}
            className={button(filter === f ? "review" : "secondary")}
            onClick={() => setFilter(f)}
          >
            {f} ({count(f)})
          </button>
        ))}
      </div>
      <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <h3 className="font-semibold text-blue-950">Prepare invoices</h3>
            <p className="mt-1">
              Select up to five. Check each original. Choose Change type for
              uncertain files. Filing needs separate approval.
            </p>
          </div>
          {chosen.length ? (
            <button
              type="button"
              className={button("secondary")}
              disabled={busy}
              onClick={() => change([])}
            >
              Clear selection ({chosen.length})
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || invalid || !next.length}
              className={button("review")}
              onClick={() => change(next)}
            >
              {next.length
                ? "Select suggested invoices (" + next.length + ")"
                : "No new suggestions in view"}
            </button>
          )}
        </div>
        {children}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <input
          type="search"
          value={search}
          aria-label="Search batch"
          onChange={(e) => setSearch(e.target.value)}
          placeholder="File, proof code, supplier or invoice"
          className="min-w-0 w-full rounded-lg border border-slate-300 p-2 md:w-80"
        />
        <span className="text-slate-600">
          {visible.length} of {rows.length} documents
        </span>
      </div>
      <div id="document-list" className="max-h-[34rem] divide-y overflow-auto">
        {!visible.length && (
          <p className="p-4 text-sm">
            No documents in this view.{" "}
            <button
              type="button"
              className="font-semibold text-blue-800 underline"
              onClick={() => {
                setFilter("All");
                setSearch("");
              }}
            >
              Show all
            </button>
          </p>
        )}
        {visible.map(({ item, hint, saved, filed, repeat, decision }, i) => {
          const { row, reason, key } = item;
          const selectable = !saved && !filed && canChoose(item, hint);
          const picked = selectable && chosen.includes(key);
          const proof = hint.kind === "proof" && !saved;
          const ready = saved && hint.kind === "invoice" && !repeat;
          const label = row.path + " " + row.sha256.slice(0, 12);
          return (
            <article
              key={key + ":" + i}
              className={
                "flex flex-wrap items-center gap-3 p-3 text-sm " +
                (picked ? "bg-blue-50" : "")
              }
            >
              {selectable && (
                <input
                  aria-label={"Select " + label}
                  className="h-5 w-5 shrink-0 accent-blue-700"
                  type="checkbox"
                  checked={picked}
                  disabled={busy || invalid || (!picked && chosen.length >= 5)}
                  onChange={() =>
                    change(
                      picked
                        ? chosen.filter((k) => k !== key)
                        : [...chosen, key],
                    )
                  }
                />
              )}
              <div className="min-w-0 flex-1 basis-60 break-words">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={
                      "rounded px-2 py-1 font-semibold " +
                      (filed
                        ? "bg-green-50 text-green-900"
                        : reason
                          ? "bg-slate-100 text-slate-700"
                          : repeat || hint.kind === "unknown"
                            ? "bg-amber-100 text-amber-950"
                            : "bg-blue-50 text-blue-900")
                    }
                  >
                    {labels[hint.kind]}
                  </span>
                  <span className="text-slate-600">
                    {hint.source}
                    {row.proofCode && " · " + row.proofCode}
                  </span>
                </div>
                <p dir="auto" className="mt-1 break-all font-semibold">
                  {item.archive ? row.source + " / " : ""}
                  {row.path}
                </p>
                {saved && (
                  <p className="text-blue-950">
                    {saved.draft.supplierName} · {saved.draft.invoiceNumber} ·{" "}
                    {saved.draft.currency} {saved.draft.invoiceTotal} ·{" "}
                    {saved.draft.invoiceDate || "Verify date"}
                  </p>
                )}
                {row.duplicateOf && (
                  <p className="break-all text-xs">
                    Original · {row.duplicateOf}
                  </p>
                )}
                {!filed && (
                  <p className="mt-1 text-slate-700">
                    {reason ||
                      (repeat
                        ? "Repeated invoice number. Use All tools to compare."
                        : decision?.next || explain[hint.kind])}
                  </p>
                )}
              </div>
              <div className="flex max-w-full flex-wrap items-center gap-2">
                {filed ? (
                  <a
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-green-800 underline"
                    href={"/admin/supplier-payables/" + filed}
                  >
                    Filed · Open payable
                  </a>
                ) : (
                  !reason && (
                    <>
                      {!saved && (
                        <select
                          aria-label={"Type for " + label}
                          className="min-h-10 max-w-full rounded-md border border-slate-300 bg-white px-2"
                          disabled={busy || invalid}
                          value={hint.source === "Your choice" ? hint.kind : ""}
                          onChange={(e) =>
                            override(key, e.target.value as Kind | "")
                          }
                        >
                          <option value="">
                            {hint.source === "Your choice"
                              ? "Reset suggestion"
                              : "Change type"}
                          </option>
                          {(
                            [
                              "invoice",
                              "proof",
                              "statement",
                              "credit",
                              "advance",
                              "other",
                            ] as const
                          ).map((k) => (
                            <option key={k} value={k}>
                              {labels[k]}
                            </option>
                          ))}
                        </select>
                      )}
                      {(ready || proof) && (
                        <button
                          type="button"
                          className={button("review")}
                          disabled={busy || invalid}
                          onClick={() => review(item)}
                        >
                          {proof ? "Find payment" : "Review invoice"}
                        </button>
                      )}
                      {saved && (
                        <button
                          type="button"
                          className={button("secondary")}
                          disabled={busy || invalid}
                          onClick={() => edit(item)}
                        >
                          Edit details
                        </button>
                      )}
                      {!saved && <Original item={item} busy={busy} />}
                    </>
                  )
                )}
              </div>
            </article>
          );
        })}
      </div>
      <p className="text-xs text-slate-600">
        Suggestions use the first page of up to 40 text PDFs and file or folder
        names. Only clear page suggestions and invoices you identify qualify for
        group selection. Keep this tab open. All tools includes comparisons,
        manual review, the internal plan and export.
      </p>
    </div>
  );
}

function Original({ item, busy }: { item: ReviewItem; busy: boolean }) {
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState("");
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [url]);
  async function open() {
    setStatus("Checking…");
    try {
      const file = await openSample(item);
      const ext = file.name.split(".").pop()?.toLowerCase();
      if (!active.current || !ext) return;
      const type =
        ext === "pdf"
          ? "application/pdf"
          : ext === "jpg"
            ? "image/jpeg"
            : "image/" + ext;
      setUrl(URL.createObjectURL(file.slice(0, file.size, type)));
      setStatus("");
    } catch {
      if (active.current) setStatus("Original unavailable");
    }
  }
  if (url)
    return (
      <a
        className="font-semibold text-blue-800 underline"
        target="_blank"
        rel="noopener noreferrer"
        href={url}
      >
        View original
      </a>
    );
  return (
    <button
      type="button"
      className="min-h-10 px-1 font-semibold text-blue-800 underline disabled:text-slate-500"
      disabled={busy || !!status}
      onClick={() => void open()}
    >
      {status || "Check original"}
    </button>
  );
}
