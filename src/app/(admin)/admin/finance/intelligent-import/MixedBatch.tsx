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
import {
  invoiceAdvice,
  supplierSummary,
  bankSummary,
  type BatchRow as Row,
  type evidenceClues,
} from "@/lib/epoch-ai/finance/importRecommendations";

type Props = {
  rows: Row[];
  clues: ReturnType<typeof evidenceClues>;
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
  clues,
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
  const [filter, setFilter] = useState<
    Group | "Attention" | "Prepared" | "Pairs"
  >("All");
  const [search, setSearch] = useState("");
  const advice = new Map(
    rows
      .filter((r) => !r.item.reason)
      .map((r) => [r.item.key, invoiceAdvice(r, clues.get(r.item.key))]),
  );
  const needsReview = (r: Row) =>
    !r.filed &&
    !r.item.reason &&
    (r.repeat ||
      !!advice.get(r.item.key)?.attention ||
      !!clues.get(r.item.key)?.warning);
  const visible = rows.filter(
    (r) =>
      (filter === "All" ||
        (filter === "Pairs"
          ? !r.item.reason && !r.filed && !!clues.get(r.item.key)?.peer
          : filter === "Attention"
            ? needsReview(r)
            : filter === "Prepared"
              ? !!r.saved && !r.item.reason && !r.filed
              : group(r) === filter)) &&
      [
        r.item.row.path,
        r.item.row.source,
        r.item.row.proofCode,
        !r.item.reason ? clues.get(r.item.key)?.reference : "",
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
  const attention = rows.filter(needsReview).length;
  const pairs = rows.filter(
    (r) =>
      !r.item.reason &&
      r.hint.kind === "invoice" &&
      clues.get(r.item.key)?.peer,
  ).length;
  const nextDraft = visible.find(
    (r) =>
      !r.item.reason && !r.filed && advice.get(r.item.key)?.attention === false,
  );
  const pending = visible.filter(
    (r) =>
      !r.filed &&
      !r.item.reason &&
      r.saved &&
      !r.repeat &&
      r.hint.kind === "invoice",
  );
  const focusGroup = (g: Group | "Prepared" | "Attention" | "Pairs") => {
    setFilter(g);
    setSearch("");
    document.getElementById("document-list")?.scrollTo(0, 0);
  };
  function guidance() {
    if (invalid)
      return [
        "Resolve the inspection errors",
        "Remove the affected source before continuing.",
      ];
    if (busy)
      return ["Checking the batch…", "Keep this tab open while checks run."];
    if (chosen.length)
      return [
        "Check your selection",
        "The list below includes selected files hidden by filters.",
      ];
    if (!visible.length)
      return [
        "No documents in this view",
        "Show all files or change your search.",
      ];
    if (filter === "Pairs")
      return [
        "Compare the originals",
        "Check the supplier, amount and payment date. Attach proof only to a recorded payment.",
      ];
    if (nextDraft)
      return [
        "Review the next invoice",
        "Verify the original and approve each filing separately.",
      ];
    if (pending.length || visible.some(needsReview))
      return [
        "Check flagged documents",
        "Review the warnings below before continuing.",
      ];
    if (next.length)
      return [
        "Check the suggested invoices",
        "Check each original. Analyze up to five invoices at a time.",
      ];
    if (visible.every((r) => group(r) === "Filed" || group(r) === "Duplicates"))
      return [
        "No further filing here",
        "Filed documents and exact duplicates are excluded from analysis.",
      ];
    if (visible.some((r) => group(r) === "Proofs"))
      return [
        "Compare proof with a recorded payment",
        "Use Find payment to check the reference. Bank reconciliation stays separate.",
      ];
    return [
      "Review the remaining documents",
      "Check document types and keep bank statements for separate reconciliation.",
    ];
  }
  const [title, guide] = guidance();
  const selectNext = next.length > 0 && !chosen.length && (
    <button
      type="button"
      disabled={busy || invalid}
      className={button("review")}
      onClick={() => change(next)}
    >
      Select suggested invoices ({next.length})
    </button>
  );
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
      <div className="rounded-xl border border-slate-200 bg-slate-50 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0 flex-1 basis-52">
            <p className="text-xs font-bold uppercase tracking-wider text-blue-800">
              Epoch recommends
            </p>
            <h3
              className="mt-1 text-lg font-bold text-[#001F3F]"
              aria-live="polite"
            >
              {title}
            </h3>
            {nextDraft && !chosen.length && !busy && !invalid && (
              <p className="mt-1 break-all">
                {nextDraft.saved?.draft.supplierName} ·{" "}
                {nextDraft.saved?.draft.invoiceNumber} ·{" "}
                {nextDraft.saved?.draft.currency}{" "}
                {nextDraft.saved?.draft.invoiceTotal}
              </p>
            )}
            <p className="mt-1 text-slate-700">{guide}</p>
          </div>
          {nextDraft && !chosen.length && !invalid && !busy && (
            <button
              type="button"
              className={button("review")}
              onClick={() => review(nextDraft.item)}
            >
              Review next invoice
            </button>
          )}
          {chosen.length > 0 ? (
            <button
              type="button"
              className={button("secondary")}
              disabled={busy}
              onClick={() => change([])}
            >
              Clear selection ({chosen.length})
            </button>
          ) : (
            !nextDraft && selectNext
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-200 px-4 py-2 text-xs font-semibold">
          <span className="text-slate-600">
            Entire batch · {rows.length} files
          </span>
          {!!remaining && (
            <button
              type="button"
              aria-pressed={filter === "Prepared"}
              className="py-1 text-blue-800 underline"
              onClick={() => focusGroup("Prepared")}
            >
              {remaining} prepared
            </button>
          )}
          {!!attention && (
            <button
              type="button"
              aria-pressed={filter === "Attention"}
              className="py-1 text-amber-900 underline"
              onClick={() => focusGroup("Attention")}
            >
              {attention} flagged for review
            </button>
          )}
          {pairs > 0 && (
            <button
              type="button"
              aria-pressed={filter === "Pairs"}
              className="py-1 text-blue-800 underline"
              onClick={() => focusGroup("Pairs")}
            >
              {pairs} possible proof {pairs === 1 ? "pair" : "pairs"}
            </button>
          )}
          <span className="text-slate-600">
            References alone cannot confirm payment.
          </span>
        </div>
        <div className="px-4 pb-2">
          {!!nextDraft && selectNext}
          {children}
        </div>
      </div>
      <div className="flex flex-wrap gap-2" aria-label="Document categories">
        {filters.map((f) => (
          <button
            type="button"
            key={f}
            aria-pressed={filter === f}
            className={button(filter === f ? "review" : "secondary")}
            onClick={() => {
              setFilter(f);
              document.getElementById("document-list")?.scrollTo(0, 0);
            }}
          >
            {f} ({count(f)})
          </button>
        ))}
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
          {(filter === "Prepared" ||
            filter === "Attention" ||
            filter === "Pairs") && <strong>{filter} · </strong>}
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
        {visible.map(
          ({ item, hint, saved, filed, repeat, decision, checks }, i) => {
            const { row, reason, key } = item;
            const clue = reason || filed ? undefined : clues.get(key);
            const plan = reason || filed ? undefined : advice.get(key);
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
                    disabled={
                      busy || invalid || (!picked && chosen.length >= 5)
                    }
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
                  {clue?.peer && (
                    <p className="mt-1 break-all text-blue-900">
                      Possible {proof ? "invoice" : "proof"} · {clue.peer} ·{" "}
                      {clue.reference}. Compare supplier and amount.
                    </p>
                  )}
                  {clue?.warning && clue.warning !== plan?.action && (
                    <p className="mt-1 text-amber-900">{clue.warning}</p>
                  )}
                  {plan && saved && (
                    <div className="mt-2 space-y-1">
                      <p
                        className={
                          plan.attention
                            ? "font-semibold text-amber-900"
                            : "font-semibold text-blue-900"
                        }
                      >
                        {plan.action}
                      </p>
                      <p className="break-words text-xs text-slate-700">
                        {supplierSummary(saved, checks)}
                      </p>
                      <p className="text-xs text-slate-700">
                        {bankSummary(checks)}
                      </p>
                      {!!decision?.reasons.length && (
                        <details className="text-xs">
                          <summary className="cursor-pointer py-1 font-semibold text-blue-800">
                            Checks to review ({decision.reasons.length})
                          </summary>
                          <ul className="list-disc space-y-1 pl-4">
                            {decision.reasons.map((reason, index) => (
                              <li key={index}>{reason}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  )}
                  {!filed && !plan && (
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
                            value={
                              hint.source === "Your choice" ? hint.kind : ""
                            }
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
          },
        )}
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
