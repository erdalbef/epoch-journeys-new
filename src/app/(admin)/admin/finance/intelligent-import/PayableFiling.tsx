"use client";
import { useEffect, useRef, useState } from "react";
import { actionButtonClass as button } from "@/components/shared/button/actionButtonStyles";
import {supplierSummary} from "@/lib/epoch-ai/finance/importRecommendations";
import { openSample, type ReviewItem } from "@/lib/epoch-ai/finance/batchReview";
import {
  company,
  filingInput,
  filingPlan,
  filingResult,
  filingScope,
  verbs,
  lifetime,
  type FilingInput,
  type FilingPlan,
} from "@/lib/epoch-ai/finance/importFiling";
import { existingOriginal, suggestDate, proposalFits, proofText } from "@/lib/epoch-ai/finance/filingAdvice";
import { inspectDraft, inspectBank, type Checks, type Sample } from "@/lib/epoch-ai/finance/prepareImport";

const api = "/api/admin/epoch-ai/finance/import-filing";
const fields = [
  "invoiceDate",
  "dueDate",
  "supplierName",
  "invoiceNumber",
  "invoiceTotal",
  "currency",
  "documentType",
  "purpose",
  "serviceDescription",
] as const;
type Props = {
  batchClue?: { reference:string; peer?:string; warning?:string };
  batchWarning?: string;
  suggestedRef?: string;
  checks?: Checks;
  edit: () => void;
  onChecks: (checks: Checks) => void;
  item: ReviewItem;
  sample?: Sample;
  back: () => void;
  done: (id: string) => void;
};
type Review = { input: FilingInput; plan: FilingPlan };
const inputStyle = "mt-1 block w-full rounded-lg border border-slate-400 bg-white p-2 text-slate-950";
const common = {
  method: "POST",
  redirect: "error",
  mode: "same-origin",
  credentials: "same-origin",
  cache: "no-store",
} as const;
const uncertain = "Save not confirmed. Check Supplier Payables and Finance Documents before trying again.";
export default function PayableFiling({ batchClue,batchWarning,item, suggestedRef, sample, back, done, checks, onChecks, edit }: Props) {
  const { row } = item;
  const d = sample?.draft;
  const [number, setNumber] = useState(d?.invoiceNumber || (!sample && suggestedRef) || "");
  const [date, setDate] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState("");
  const [view, setView] = useState("");
  const [existing, setExisting] = useState("");
  const [evidence, setEvidence] = useState(checks);
  const [expired, setExpired] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (!review) return;
    const timer = setTimeout(
      () => {
        setExpired(true);
        setConfirmed(false);
      },
      Math.max(0, review.plan.issued + lifetime - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [review]);
  useEffect(() => {
    let disposed = false,
      url = "";
    const types: Record<string, string> = {
      pdf: "application/pdf",
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      webp: "image/webp",
    };
    void openSample(item)
      .then((file) => {
        if (disposed) return;
        const type = types[file.name.split(".").pop()!.toLowerCase()];
        if (!type) throw Error();
        url = URL.createObjectURL(file.slice(0, file.size, type));
        setView(url);
      })
      .catch(() => {
        if (!disposed) setMessage("Original unavailable. Select this file again.");
      });
    return () => {
      disposed = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [item]);
  const root = useRef<HTMLElement>(null);
  // Opening Review invoice permits one metadata lookup. Only submit sends
  // the original to the filing route, after a separate explicit approval.
  const initialInvoiceCheck = useRef(d ? check : null);
  useEffect(() => {
    root.current?.focus();
    const initial = initialInvoiceCheck.current;
    initialInvoiceCheck.current = null;
    if (initial) void initial();
  }, []);
  function input(candidate: ReturnType<typeof suggestDate>) {
    const data = d && candidate ? { ...d, invoiceDate: candidate.date } : d;
    const file = row.path.split("/").pop()!;
    const base = { file, company, sha256: row.sha256, bytes: row.bytes, invoiceNumber: number };
    return filingInput.safeParse(
      data && sample
        ? {
            ...base,
            kind: "invoice",
            documentType: data.documentType,
            supplier: data.supplierName,
            date: data.invoiceDate,
            ...(candidate ? { dateFromPayableId: candidate.id } : {}),
            due: data.dueDate || "",
            currency: data.currency,
            amount: data.invoiceTotal,
            purpose: data.purpose || "",
            service: data.serviceDescription || "",
            corrections: fields.filter((k) => (data[k] || "") !== (sample.original[k] || "")),
          }
        : { ...base, kind: "proof", paymentDate: date },
    );
  }
  async function check(refresh = false) {
    if (lock.current || saved) return;
    lock.current = true;
    setReview(null);
    setConfirmed(false);
    setExisting("");
    setExpired(false);
    setPending(true);
    setMessage("");
    try {
      const signal = AbortSignal.timeout(60000);
      let results = checks;
      if (d && (refresh || !results)) {
        results = await inspectDraft(d, row.sha256, signal);
        onChecks(results);
      }
      const linked = d && existingOriginal(d, results);
      if (linked) {
        setExisting(linked);
        return;
      }
      const candidate = sample ? suggestDate(sample, results) : null;
      const parsed = input(candidate);
      if (!parsed.success) {
        setMessage(
          d
            ? !d.invoiceDate && !candidate
              ? "Check the invoice date on the original. Choose Edit details to enter it."
              : "Check the final invoice type, supplier, reference, dates, amount and currency in Edit details."
            : "Enter the supplier invoice number and check the payment date.",
        );
        return;
      }
      if (d && candidate) {
        const bank = await inspectBank({ ...d, invoiceDate: candidate.date }, signal);
        results = { ...results, bank };
      }
      setEvidence(results);
      const r = await fetch(api, {
        ...common,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
        signal,
      });
      const value = await r.json();
      if (!r.ok) {
        setMessage(value.error || "Review unavailable.");
        return;
      }
      const plan = filingPlan.parse(value.plan);
      if (value.writes !== false || (parsed.data.kind === "proof") !== (plan.action === "proof"))
        throw Error();
      if (
        !proposalFits(parsed.data, plan, results) ||
        (sample?.duplicates.length && plan.action === "draft")
      ) {
        setMessage(
          "The proposed action conflicts with the record search. Compare the records before filing.",
        );
        return;
      }
      setReview({ input: parsed.data, plan });
    } catch {
      setMessage("Checks could not finish. Verify your session and refresh checks. Nothing was filed.");
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  async function submit() {
    if (!confirmed || !review || !view || expired || lock.current || saved) return;
    lock.current = true;
    setPending(true);
    setConfirmed(false);
    setMessage("");
    let sent = false;
    try {
      const f = await openSample(item);
      if (f.name !== review.input.file || f.size !== review.input.bytes) throw Error();
      const form = new FormData();
      form.append("approval", JSON.stringify({ ...review, confirmed: true }));
      form.append("file", f, f.name);
      sent = true;
      const r = await fetch(api, { ...common, headers: { "X-Epoch-Filing": filingScope }, body: form });
      const value = await r.json();
      if (!r.ok) {
        setMessage(value.error || uncertain);
        return;
      }
      const v = filingResult.parse(value);
      if (
        v.action !== review.plan.action ||
        v.sha256 !== item.row.sha256 ||
        (review.plan.payableId && v.payableId !== review.plan.payableId)
      )
        throw Error();
      setSaved(v.payableId);
      done(v.payableId);
    } catch {
      setMessage(sent ? uncertain : "The original is unavailable or changed. Inspect it again.");
    } finally {
      setReview(null);
      lock.current = false;
      setPending(false);
    }
  }
  const p = review?.plan;
  const suggested = review?.input.kind === "invoice" && !!review.input.dateFromPayableId;
  const bank = evidence?.bank;
  const label =
    p?.action === "draft"
      ? "Approve & save draft"
      : p?.action === "proof"
        ? "Approve & attach proof"
        : "Approve & attach invoice";
  return (
    <section
      ref={root}
      tabIndex={-1}
      className="mx-auto max-w-3xl space-y-4 rounded-xl border border-slate-200 bg-white p-5 text-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" disabled={pending} className={button("secondary")} onClick={back}>
          Back to documents
        </button>
        <span className="text-xs font-bold uppercase tracking-wider text-blue-800">
          {saved ? "Filed" : "03 · Review & approve"}
        </span>
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium text-slate-600">
          {company} · {d ? "Supplier invoice" : "Payment proof"}
        </p>
        <h2 className="break-words text-xl font-bold text-[#001F3F]">
          {d?.supplierName || (p?.supplier ?? "Find a recorded payment")}
        </h2>
        <p className="break-all text-sm text-slate-600">{row.path}</p>
        <div className="flex flex-wrap items-center gap-4 pt-1">
          {view && (
            <a
              className="font-semibold text-blue-800 underline"
              href={view}
              target="_blank"
              rel="noopener noreferrer"
            >
              View original
            </a>
          )}
          {d && !saved && (
            <button
              type="button"
              disabled={pending}
              className="font-semibold text-blue-800 underline disabled:text-slate-500"
              onClick={edit}
            >
              Edit details
            </button>
          )}
        </div>
      </div>
      {!saved && (batchClue||batchWarning||sample) && <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
        {sample&&<p className="break-words">{supplierSummary(sample,evidence)}</p>}
        {batchWarning&&<p className="font-semibold text-amber-900">Batch check · {batchWarning}</p>}
        {batchClue?.warning&&<p className="font-semibold text-amber-900">{batchClue.warning}</p>}
        {batchClue?.peer&&number.trim()===batchClue.reference&&<p className="break-all text-blue-950">Same reference in {batchClue.peer} · {batchClue.reference}. Compare the originals. Payment and reconciliation require separate checks.</p>}
      </div>}
      {saved ? (
        <div role="status" className="space-y-2 rounded-lg bg-emerald-50 p-4 text-emerald-950">
          <p>
            <strong>Original filed.</strong> Payment and reconciliation unchanged.
          </p>
          <a className="underline" href={"/admin/supplier-payables/" + saved}>
            Open Supplier Payable
          </a>
        </div>
      ) : (
        <>
          {d ? (
            <div className="text-sm">
              <p className="break-words font-semibold">
                Invoice {number} · {d.currency} {d.invoiceTotal}
              </p>
              <p>
                Invoice date {p?.date || d.invoiceDate || "unconfirmed"} · Due {d.dueDate || "unspecified"}
              </p>
              {suggested && (
                <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-950">
                  Check the suggested invoice date against the original. This date comes from the matching
                  payable.
                </p>
              )}
              <p className="break-words text-slate-600">{d.serviceDescription}</p>
            </div>
          ) : (
            <div className="space-y-3">
              <p>
                Attach evidence to a recorded supplier payment. Use the supplier invoice number. Choose
                evidence for one payment only. Keep statements with unrelated transactions for separate
                review.
              </p>
              <label className="block">
                Supplier invoice number
                {suggestedRef&&<span className="block text-sm text-amber-900">Suggested from the first page of the proof. Verify the invoice number before searching.</span>}
                <input
                  className={inputStyle}
                  value={number}
                  disabled={pending || !!review}
                  onChange={(e) => setNumber(e.target.value)}
                />
              </label>
              <label className="block">
                Payment date if needed
                <input
                  type="date"
                  className={inputStyle}
                  value={date}
                  disabled={pending || !!review}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
            </div>
          )}
          {existing ? (
            <div className="space-y-2 rounded-xl bg-blue-50 p-4 text-blue-950">
              <h3 className="font-bold">An invoice is already attached</h3>
              <p>Compare the saved original before adding anything else. Nothing has changed.</p>
              <a
                className="font-semibold underline"
                href={"/admin/supplier-payables/" + existing}
                target="_blank"
                rel="noopener noreferrer"
              >
                View existing payable
              </a>
            </div>
          ) : !p ? (
            !pending && (
              <button
                type="button"
                className={button("review")}
                disabled={!number.trim()}
                onClick={() => void check(true)}
              >
                {d ? "Refresh checks" : "Find recorded payment"}
              </button>
            )
          ) : (
            <>
              <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-blue-950">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-blue-800">Epoch recommends</p>
                  <h3 className="text-xl font-bold">{verbs[p.action]}</h3>
                  <p className="break-words text-sm">
                    {p.supplier} · {p.service} · {p.reference}
                  </p>
                </div>
                <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                  {[
                    [p.action === "draft" ? "Draft total" : "Invoice " + number, p.amount],
                    ["Paid", p.paid],
                    ["Credit", p.credit],
                    [p.action === "draft" ? "Draft balance" : "Balance", p.balance],
                  ].map(([name, value]) => (
                    <div key={name} className="rounded-lg bg-white p-2">
                      <dt className="break-words text-xs text-slate-600">{name}</dt>
                      <dd className="break-words font-bold tabular-nums">
                        {p.currency} {value}
                      </dd>
                    </div>
                  ))}
                </dl>
                {p.payment && (
                  <p className="break-words font-bold">
                    Payment {p.date} · {p.currency} {p.payment.amount} ·{" "}
                    {p.payment.method.replaceAll("_", " ")} · {p.payment.reference || p.payment.id}
                  </p>
                )}
                {p.action === "draft" ? (
                  <p className="text-sm">
                    Save one unpaid draft and its original. The payable still needs separate approval.
                  </p>
                ) : (
                  <div className="text-sm">
                    <p className="font-semibold text-emerald-900">
                      Existing payable matched · {p.paymentStatus.replaceAll("_", " ")} · {proofText(p)}
                    </p>
                    <p>
                      {p.action === "original"
                        ? "The invoice PDF or image is missing."
                        : "Proof is missing for the selected payment."}{" "}
                      Only this document will be added.
                    </p>
                    <p>Balance change · {p.currency} 0.00</p>
                  </div>
                )}
                <p className="text-sm">
                  Finance Documents · {p.date.slice(0, 7)}. Payment, ledger and bank reconciliation stay
                  unchanged.
                </p>
              </div>
              <details className="break-words text-sm text-slate-700">
                <summary className="cursor-pointer font-semibold text-blue-800">Checks and evidence</summary>
                <div className="mt-2 space-y-1">
                  <p>One active supplier and service matched. The accounting period is open.</p>
                  {d && (
                    <p>
                      Existing payable matches · {evidence?.finance?.payables.length ?? 0}. Bank hints ·{" "}
                      {bank?.available ? bank.hints.length : "unavailable"}
                      {bank?.limited ? " (limited)" : ""}. Hints never verify payment.
                    </p>
                  )}
                  {bank?.hints.map((h) => (
                    <p key={h.key}>
                      {h.date} · {h.reasons.join(" · ")}
                    </p>
                  ))}
                  {d?.evidence && <p>Extracted evidence · {d.evidence}</p>}
                  {review?.input.kind === "invoice" &&
                    review.input.corrections.map((k) => (
                      <p key={k}>
                        {k} · {sample?.original[k] || "Missing from extraction"} →{" "}
                        {k === "invoiceDate" ? p.date : d?.[k] || "Cleared"}
                      </p>
                    ))}
                  <p className="break-all">SHA-256 · {row.sha256}</p>
                  {p.payableId && (
                    <a
                      className="font-semibold underline"
                      href={"/admin/supplier-payables/" + p.payableId}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      View existing payable
                    </a>
                  )}
                </div>
              </details>
              {expired ? (
                <p role="alert">This review expired. Refresh checks before approving.</p>
              ) : (
                <label className="flex gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0"
                    disabled={pending || !view}
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                  />
                  I verified the original, {company}, the supplier, dates, amounts and{" "}
                  {p.payment ? "this payment" : "applicable terms"}.
                  {suggested ? " I confirm the suggested invoice date of " + p.date + "." : ""}
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                {!expired && (
                  <button
                    type="button"
                    disabled={pending || !confirmed || !view}
                    className={button("confirm")}
                    onClick={() => void submit()}
                  >
                    {label}
                  </button>
                )}
                {expired || d ? (
                  <button
                    type="button"
                    disabled={pending}
                    className={button(expired ? "review" : "secondary")}
                    onClick={() => void check(true)}
                  >
                    Refresh checks
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={pending}
                    className={button("secondary")}
                    onClick={() => {
                      setReview(null);
                      setConfirmed(false);
                      setMessage("");
                    }}
                  >
                    Change selection
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
      {pending && <p role="status">Checking the original and financial records…</p>}
      {message && (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">
          {message}
        </p>
      )}
    </section>
  );
}
