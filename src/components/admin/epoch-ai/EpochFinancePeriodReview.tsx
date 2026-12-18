"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useEffect, useRef, useState } from "react";
import {
  calculateTaxScenarios, type ReviewedMovement, type summarizeFinancePeriod,
} from "@/lib/epoch-ai/finance/periodFinanceReview";

type Account = { id: string; name: string; currency: string };
type Review = {
  account: Account;
  summary: ReturnType<typeof summarizeFinancePeriod>;
  closingStatement?: { id: string; date: string; amount: number } | null;
  rows?: ReviewedMovement[];
};
type Download = { name: string; url: string };
const endpoint = "/api/admin/epoch-ai/finance/period-review";
const control = "mt-1 block rounded-md border border-slate-300 px-2 py-2 text-sm";
const action = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-[#8B0000] disabled:opacity-50";
const cell = "px-2 py-1.5 text-right tabular-nums";
const monthName = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });

function money(cents: number, currency: string) {
  return /^[A-Z]{3}$/.test(currency)
    ? new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(cents / 100)
    : `${(cents / 100).toFixed(2)} ${currency}`;
}

const taxFields = [
  ["taxableResult", "Accountant’s taxable result before these adjustments"],
  ["supplierCostsAtRisk", "Supplier costs deducted and under review"],
  ["cashAndAdvanceCostsAtRisk", "Cash or advance costs deducted and under review"],
  ["rate", "Corporate tax rate (%)"],
  ["prepayments", "Verified prepayments or credits"],
] as const;

function TaxScenarios({ currency }: { currency: string }) {
  const [values, setValues] = useState({
    taxableResult: "", supplierCostsAtRisk: "", cashAndAdvanceCostsAtRisk: "", rate: "", prepayments: "",
  });
  const rows = calculateTaxScenarios(values);
  const inputsComplete = Object.values(values).every((value) => value.trim());
  return (
    <details className="rounded-lg border border-slate-200 p-3">
      <summary className="cursor-pointer font-semibold text-[#001F3F]">Corporate tax scenarios</summary>
      <p className="my-2 text-sm text-slate-600">
        Enter figures in {currency} for one company. Use the taxable result from your accountant. Enter only costs
        already deducted in that result. Use zero where an amount has been confirmed as zero.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {taxFields.map(([key, label]) => (
          <label key={key} className="text-sm font-medium">
            {label}
            <input type="text" inputMode="decimal" value={values[key]} className={control}
              onChange={(event) => setValues((previous) => ({ ...previous, [key]: event.target.value }))} />
          </label>
        ))}
      </div>
      {!rows && inputsComplete && <p role="alert" className="mt-2 text-sm text-amber-900">
        Enter valid amounts with up to two decimals and a rate from 0 to 100.
      </p>}
      {rows && <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="bg-slate-50">
            <th className="px-2 py-1.5 text-left">Scenario</th><th className={cell}>Taxable result</th>
            <th className={cell}>Gross tax</th><th className={cell}>Estimated balance</th>
          </tr></thead>
          <tbody>{rows.map((row) => <tr key={row.label} className="border-b border-slate-100">
            <th scope="row" className="px-2 py-1.5 text-left font-normal">{row.label}</th>
            <td className={cell}>{money(row.taxableResult, currency)}</td>
            <td className={cell}>{money(row.grossTax, currency)}</td>
            <td className={cell}>{money(row.balance, currency)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </details>
  );
}

export default function EpochFinancePeriodReview() {
  const mounted = useRef(false);
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [downloads, setDownloads] = useState<Download[]>([]);
  const [busy, setBusy] = useState<"year-to-date" | "month" | null>(null);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(0);
  const [year, month] = period.split("-").map(Number);
  const account = accounts.find((item) => item.id === accountId);
  const enabled = !!account && year >= 2000 && year <= 2100 && month >= 1 && month <= 12 && !busy;

  useEffect(() => {
    mounted.current = true;
    const abort = new AbortController();
    void fetch(endpoint, { signal: abort.signal, cache: "no-store" }).then(async (res) => {
      if (!res.ok) throw new Error("Bank accounts could not be loaded.");
      const data = await res.json() as { accounts: Account[] };
      setAccounts(data.accounts);
      setAccountId(data.accounts[0]?.id ?? "");
    }).catch((reason: unknown) => {
      if (!abort.signal.aborted) setError(reason instanceof Error ? reason.message : "Bank accounts could not be loaded.");
    });
    return () => {
      mounted.current = false;
      abort.abort();
    };
  }, []);

  useEffect(() => () => {
    for (const file of downloads) URL.revokeObjectURL(file.url);
  }, [downloads]);

  function clearResults() {
    setReview(null);
    setError("");
    setDownloads([]);
    setUnavailable(0);
  }

  async function run(scope: "year-to-date" | "month") {
    setError("");
    setBusy(scope);
    if (scope === "month") {
      setDownloads([]);
      setUnavailable(0);
    } else {
      setReview(null);
    }
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId, year, month, scope }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error(data?.error || data?.message || "Finance review could not be completed.");
      if (!mounted.current) return;
      const result = data as Review;
      if (scope === "year-to-date") {
        setReview(result);
      } else {
        if (result.summary.months.some(({ limited }) => limited)) {
          throw new Error("This month exceeds the review limit. Use Monthly Accounting to export the full period.");
        }
        if (!result.rows?.length) throw new Error("Import this month’s bank movements first.");
        const { buildProofPackage } = await import("@/lib/epoch-ai/finance/buildProofPackage");
        const pack = await buildProofPackage({
          period, currency: result.account.currency, accountName: result.account.name, rows: result.rows,
        });
        if (!mounted.current) return;
        setUnavailable(pack.unavailableCount);
        setDownloads(pack.files.map(({ name, blob }) => ({ name, url: URL.createObjectURL(blob) })));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Finance review could not be completed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-lg font-bold text-[#001F3F]">Bank evidence and year-end review</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">
          Bank account
          <select className={control} value={accountId} disabled={!!busy}
            onChange={(event) => { setAccountId(event.target.value); clearResults(); }}>
            {!accounts.length && <option value="">No account selected</option>}
            {accounts.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.currency}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">
          Through month
          <input type="month" className={control} value={period} min="2000-01" max="2100-12" disabled={!!busy}
            onChange={(event) => { setPeriod(event.target.value); clearResults(); }} />
        </label>
        <button type="button" className={actionButtonClass("review")} disabled={!enabled} onClick={() => void run("year-to-date")}>
          {busy === "year-to-date" ? "Reviewing…" : "Review year to date"}
        </button>
        <button type="button" className={actionButtonClass("review")} disabled={!enabled} onClick={() => void run("month")}>
          {busy === "month" ? "Preparing…" : "Prepare month Excel and proof ZIPs"}
        </button>
      </div>
      <div aria-live="polite">
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {downloads.length > 0 && <div className="space-y-2 text-sm">
          {unavailable > 0 && <p className="text-amber-900">
            {unavailable} linked original(s) could not be included. The Excel report marks the affected rows.
          </p>}
          <ul className="flex flex-wrap gap-3">
            {downloads.map(({ name, url }) => <li key={name}>
              <a className="font-semibold text-[#8B0000] underline" href={url} download={name}>{name}</a>
            </li>)}
          </ul>
        </div>}
      </div>
      {review && <ReviewSummary review={review} />}
      {account && <TaxScenarios key={account.id} currency={account.currency} />}
    </section>
  );
}

function ReviewSummary({ review }: { review: Review }) {
  const { summary, closingStatement, account } = review;
  const currency = account.currency;
  const monthWithNoMovements = summary.months.some(({ movements }) => movements === 0);
  const ledgerGaps = summary.months.reduce((sum, month) => sum + month.ledgerGaps, 0);
  return (
    <div className="space-y-4 text-sm text-slate-700" aria-live="polite">
      <dl className="grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-4">
        <div><dt>Bank credits</dt><dd className="font-bold">{money(summary.inflow, currency)}</dd></div>
        <div><dt>Bank debits</dt><dd className="font-bold">{money(summary.outflow, currency)}</dd></div>
        <div><dt>Net bank movement</dt><dd className="font-bold">{money(summary.inflow - summary.outflow, currency)}</dd></div>
        <div><dt>Latest statement closing balance</dt><dd className="font-bold">
          {closingStatement ? <a className="text-[#8B0000] underline"
            href={`/admin/finance/bank-statements/${encodeURIComponent(closingStatement.id)}`}>
            {money(Math.round(closingStatement.amount * 100), currency)} · {closingStatement.date}
          </a> : "Unavailable"}
        </dd></div>
      </dl>
      <p>Totals reflect imported movements. Evidence status uses saved links and document types.</p>
      {monthWithNoMovements && <p className="text-amber-900">Months with no imported movements need a coverage check.</p>}
      {summary.months.some(({ limited }) => limited) && <p className="text-amber-900">
        A month exceeded the review limit. Some figures and findings are partial.
      </p>}
      {summary.months.some(({ foreignCurrencyCount }) => foreignCurrencyCount > 0) &&
        <p className="text-amber-900">Movements in other currencies are excluded from these account totals.</p>}
      {summary.repeatCount > 0 && <p className="text-amber-900">
        {summary.repeatCount} repeated import(s) across statements were omitted from the totals. Review the statement links.
      </p>}
      {ledgerGaps > 0 && <p className="text-amber-900">
        {ledgerGaps} posted ledger movement(s) need a statement link or coverage check.
      </p>}
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead><tr className="bg-slate-50">
            <th className="px-2 py-1.5 text-left">Month</th><th className={cell}>Credits</th>
            <th className={cell}>Debits</th><th className={cell}>Net</th><th className={cell}>Movements</th>
          </tr></thead>
          <tbody>{summary.months.map((row) => <tr key={row.month} className="border-b border-slate-100">
            <th scope="row" className="px-2 py-1.5 text-left font-normal">{monthName.format(new Date(Date.UTC(2000, row.month - 1)))}</th>
            <td className={cell}>{money(row.inflow, currency)}</td>
            <td className={cell}>{money(row.outflow, currency)}</td>
            <td className={cell}>{money(row.inflow - row.outflow, currency)}</td>
            <td className={cell}>{row.movements || "None imported"}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {summary.groups.length > 0 && <details className="rounded-lg border border-slate-200 p-3">
        <summary className="cursor-pointer font-semibold">Debits by evidence status</summary>
        <dl className="mt-2 space-y-1">{summary.groups.map(({ label, count, cents }) => (
          <div className="flex flex-wrap justify-between gap-2" key={label}>
            <dt>{label} ({count})</dt><dd>{money(cents, currency)}</dd>
          </div>
        ))}</dl>
      </details>}
      {summary.exceptions.length > 0 && <details className="rounded-lg border border-slate-200 p-3">
        <summary className="cursor-pointer font-semibold">Largest movements to review</summary>
        <ul className="mt-2 space-y-2">{summary.exceptions.map(({ row, label }) => (
          <li key={row.id} className="break-words">
            <span className="font-medium">{row.date} · {row.direction === "OUT" ? "Paid" : "Received"} {money(Math.round(row.amount * 100), row.currency)}</span>
            <span> · {label} · {row.description} {row.reference ? `· Ref. ${row.reference}` : ""}</span>
            {" "}<a className="text-[#8B0000] underline" href={`/admin/finance/bank-statements/${encodeURIComponent(row.statementId)}`}>View statement</a>
          </li>
        ))}</ul>
      </details>}
    </div>
  );
}
