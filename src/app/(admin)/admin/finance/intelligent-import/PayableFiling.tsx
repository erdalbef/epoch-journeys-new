"use client";
import { useEffect, useRef, useState } from "react";
import { actionButtonClass as button } from "@/components/shared/button/actionButtonStyles";
import { openSample, type ReviewItem } from "@/lib/epoch-ai/finance/batchReview";
import {
  company,
  filingInput,
  filingPlan,
  filingResult,
  filingScope,
  verbs,
  type FilingInput,
  type FilingPlan,
} from "@/lib/epoch-ai/finance/importFiling";
import type { Sample } from "@/lib/epoch-ai/finance/prepareImport";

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
type Props = { item: ReviewItem; sample?: Sample; back: () => void; done: (id: string) => void };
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
export default function PayableFiling({ item, sample, back, done }: Props) {
  const { row } = item;
  const d = sample?.draft;
  const [number, setNumber] = useState(d?.invoiceNumber || "");
  const [date, setDate] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState("");
  const [view, setView] = useState("");
  const lock = useRef(false);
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
  useEffect(
    () => () => {
      if (view) URL.revokeObjectURL(view);
    },
    [view],
  );
  async function see() {
    try {
      if (view) {
        window.open(view, "_blank", "noopener,noreferrer");
        return;
      }
      const f = await openSample(item);
      const types: Record<string, string> = {
        pdf: "application/pdf",
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        webp: "image/webp",
      };
      const url = URL.createObjectURL(f.slice(0, f.size, types[f.name.split(".").pop()!.toLowerCase()]));
      setView(url);
    } catch {
      setMessage("Original unavailable. Select the file again.");
    }
  }
  function input() {
    const file = row.path.split("/").pop()!;
    const base = { file, company, sha256: row.sha256, bytes: row.bytes, invoiceNumber: number };
    return filingInput.safeParse(
      d && sample
        ? {
            ...base,
            kind: "invoice",
            documentType: d.documentType,
            supplier: d.supplierName,
            date: d.invoiceDate,
            due: d.dueDate || "",
            currency: d.currency,
            amount: d.invoiceTotal,
            purpose: d.purpose || "",
            service: d.serviceDescription || "",
            corrections: fields.filter((k) => (d[k] || "") !== (sample.original[k] || "")),
          }
        : { ...base, kind: "proof", paymentDate: date },
    );
  }
  async function check() {
    if (lock.current || saved) return;
    const parsed = input();
    if (!parsed.success) {
      setMessage(
        d
          ? "Check the supplier, final invoice type, reference, currency, total and invoice date in Resume draft."
          : "Enter a supplier invoice number and check the payment date.",
      );
      return;
    }
    lock.current = true;
    setPending(true);
    setMessage("");
    setConfirmed(false);
    try {
      const r = await fetch(api, {
        ...common,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const value = await r.json();
      if (!r.ok) {
        setMessage(value.error || "Review unavailable.");
        return;
      }
      const plan = filingPlan.parse(value.plan);
      if (value.writes !== false || (parsed.data.kind === "proof") !== (plan.action === "proof"))
        throw Error();
      setReview({ input: parsed.data, plan });
    } catch {
      setMessage("Review unavailable. Nothing was submitted for filing.");
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  async function submit() {
    if (!confirmed || !review || lock.current || saved) return;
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
  return (
    <section
      ref={root}
      tabIndex={-1}
      className="max-w-3xl space-y-4 rounded-xl border border-slate-200 bg-white p-5 text-slate-900"
    >
      <button type="button" disabled={pending} className={button("secondary")} onClick={back}>
        Back to documents
      </button>
      <h2 className="text-xl font-bold">
        {d ? "Supplier invoice" : "Payment proof"} · {company}
      </h2>
      <p className="break-all text-sm">
        {row.path} · {row.sha256.slice(0, 12)}
      </p>
      {view ? (
        <a
          className="font-semibold text-blue-800 underline"
          href={view}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open checked original
        </a>
      ) : (
        <button type="button" className={button("secondary")} onClick={() => void see()}>
          Preview original locally
        </button>
      )}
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
            <div>
              <p className="font-semibold">
                {d.supplierName} · {number} · {d.currency} {d.invoiceTotal}
              </p>
              <p>
                Invoice date {d.invoiceDate || "missing"} · Due {d.dueDate || "unspecified"}
              </p>
              <p className="break-words text-sm">{d.serviceDescription}</p>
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
          {!p ? (
            <>
              <p className="text-sm">This check uses metadata only. Filing requires your approval.</p>
              <button
                type="button"
                className={button("review")}
                disabled={pending || !number.trim()}
                onClick={() => void check()}
              >
                {d ? "Check supplier and invoice" : "Find recorded payment"}
              </button>
            </>
          ) : (
            <div className="space-y-3 rounded-xl bg-slate-50 p-4">
              <h3 className="text-lg font-bold">{verbs[p.action]}</h3>
              <p>
                {p.supplier} · {p.service} · {p.reference}
              </p>
              <p>
                Invoice {number} · {p.currency} {p.amount} · Paid {p.paid} · Balance {p.balance}
              </p>
              {p.payment && (
                <p className="font-bold">
                  Payment {p.date} · {p.currency} {p.payment.amount} · {p.payment.method.replaceAll("_", " ")}{" "}
                  · {p.payment.reference || p.payment.id}
                </p>
              )}
              <p>
                {p.action === "draft"
                  ? "Create one unpaid draft for separate payable approval."
                  : "Add only this document to the existing record."}{" "}
                File the original in Finance Documents for {p.date.slice(0, 7)}. Payment, ledger and
                reconciliation stay unchanged.
              </p>
              <label className="flex gap-2">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0"
                  checked={confirmed}
                  disabled={pending}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                I verified the original, the company, the supplier, the dates and amounts
                {p.payment ? " and this specific payment" : " and applicable terms"}.
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={pending || !confirmed}
                  className={button("confirm")}
                  onClick={() => void submit()}
                >
                  {verbs[p.action]}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  className={button("secondary")}
                  onClick={() => {
                    setReview(null);
                    setConfirmed(false);
                  }}
                >
                  Change selection
                </button>
              </div>
            </div>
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
