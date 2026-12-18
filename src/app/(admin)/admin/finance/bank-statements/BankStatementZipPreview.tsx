"use client";

import { useEffect, useRef, useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { buildImportPreview, extractImportArchiveFile, LIMITS, type Preview } from "@/lib/epoch-ai/finance/importPreview";
import { bankZipManifestSuggestions, bankZipProposedFields, eligibleBankMovementCandidates, type BankZipSuggestion } from "@/lib/accounting/bankZipInputSuggestions";
import type { BankMovementPreview } from "@/lib/accounting/previewBankMovementImport";

const MAX_MOVEMENT_BYTES = 4 * 1024 * 1024;
const number = (cents: number | null) => cents == null ? "Not provided" : new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(cents / 100);
type Props = { accounts: { id: string; name: string; currency: string }[]; period?: { year: number; month: number } };
type Result = BankMovementPreview & { entryPath: string };
const control = "mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100";

export default function BankStatementZipPreview({ accounts, period }: Props) {
  const [archive, setArchive] = useState<File | null>(null);
  const [inventory, setInventory] = useState<Preview | null>(null);
  const [entryPath, setEntryPath] = useState("");
  const eurAccounts = accounts.filter(a => a.currency === "EUR");
  const [account, setAccount] = useState(eurAccounts.length === 1 ? eurAccounts[0].id : "");
  const fixedMonth = period ? `${period.year}-${String(period.month).padStart(2, "0")}` : "";
  const [month, setMonth] = useState(fixedMonth);
  const [opening, setOpening] = useState("");
  const [closing, setClosing] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [suggestions, setSuggestions] = useState<BankZipSuggestion[]>([]);
  const [fromManifest, setFromManifest] = useState(false);
  const reviewRef = useRef<HTMLDivElement>(null);
  const scrollToReview = useRef(false);
  const rows = inventory?.rows ?? [];
  const nested = rows.some(r => /\.zip$/i.test(r.path));
  const archiveBlocked = !!inventory && (inventory.errors.length > 0 || nested);
  const candidates = eligibleBankMovementCandidates(rows, MAX_MOVEMENT_BYTES);
  const otherEntries = rows.filter(r => !candidates.some(c => c.path === r.path));
  const selected = candidates.find(r => r.path === entryPath);

  function clearSelectedReview() {
    setResults(previous => previous.filter(result => result.entryPath !== entryPath));
  }

  function chooseCandidate(path: string, hints: BankZipSuggestion[]) {
    setEntryPath(path);
    setResults(previous => previous.filter(result => result.entryPath !== path));
    const fields = bankZipProposedFields(path, hints, fixedMonth);
    setMonth(fields.month);
    setOpening(fields.openingBalance);
    setClosing(fields.closingBalance);
    setFromManifest(fields.fromManifest);
    setError("");
  }

  function resetSelection() {
    setInventory(null); setEntryPath(""); setResults([]); setSuggestions([]);
    setMonth(fixedMonth); setOpening(""); setClosing(""); setFromManifest(false);
    setAccount(eurAccounts.length === 1 ? eurAccounts[0].id : "");
  }

  useEffect(() => {
    if (inventory && !busy && scrollToReview.current) {
      scrollToReview.current = false;
      reviewRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [inventory, busy]);

  async function scan() {
    if (!archive || busy) return;
    setBusy(true); setError(""); resetSelection();
    try {
      const result = await buildImportPreview([archive], setProgress, { includePackageMetadata: true });
      const eligible = eligibleBankMovementCandidates(result.rows, MAX_MOVEMENT_BYTES);
      if (!result.errors.length && !result.rows.some(row => /\.zip$/i.test(row.path))) {
        const manifests: unknown[] = [];
        const metadata = result.rows.filter(row => row.kind === "Package manifest" && row.status === "ready");
        // Never infer from a subset of potentially conflicting manifests.
        if (metadata.length <= 12) {
          for (const row of metadata) {
            try {
              const file = await extractImportArchiveFile(archive, row.path, row.sha256, 64 * 1024);
              manifests.push(JSON.parse(await file.text()));
            } catch {
              // Malformed optional metadata is not a source of approval or balance values.
              manifests.length = 0;
              break;
            }
          }
        }
        const hints = bankZipManifestSuggestions(manifests, eligible);
        setSuggestions(hints);
        if (eligible.length === 1) chooseCandidate(eligible[0].path, hints);
      }
      scrollToReview.current = true;
      setInventory(result);
    } catch { setError("The ZIP could not be inspected safely."); }
    finally { setBusy(false); setProgress(""); }
  }

  async function review() {
    if (!archive || !selected || !account || !month || archiveBlocked || busy) return;
    setBusy(true); setError(""); setProgress("Checking the selected movement file…");
    // Clear any previous result for the selected entry, including if this check fails.
    setResults(previous => previous.filter(r => r.entryPath !== entryPath));
    try {
      const file = await extractImportArchiveFile(archive, selected.path, selected.sha256, MAX_MOVEMENT_BYTES);
      const form = new FormData();
      form.append("accountId", account); form.append("month", month);
      form.append("openingBalance", opening.trim()); form.append("closingBalance", closing.trim());
      form.append("sha256", selected.sha256); form.append("file", file);
      const response = await fetch("/api/admin/finance/bank-statements/preview", { method: "POST", body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : data.message || "Review failed.");
      if (data.sha256 !== selected.sha256 || data.accountId !== account || data.month !== month || !Array.isArray(data.referenceKeys)) throw new Error("Review response does not match this selection.");
      setResults(previous => [...previous, { ...data, entryPath }]);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to review movements."); }
    finally { setBusy(false); setProgress(""); }
  }
  const overlapping = (r: Result) => {
    const refs = new Set(r.referenceKeys);
    return results.some(other => other.entryPath !== r.entryPath && other.accountId === r.accountId &&
      (other.month === r.month || other.referenceKeys.some(ref => refs.has(ref))));
  };

  return (
    <section className="mt-5 space-y-4">
      <div>
        <h2 className="text-lg font-bold text-[#001F3F]">1. Inspect bank ZIP</h2>
        <p className="mt-1 text-sm text-slate-600">Choose a ZIP containing bank movement files and original documents. Preview does not save any records.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block flex-1 text-sm font-semibold text-slate-700">
          ZIP archive
          <input type="file" accept=".zip" disabled={busy} className={control} onChange={event => {
            setArchive(event.target.files?.[0] ?? null); resetSelection(); setError("");
          }} />
          <span className="mt-1 block text-xs font-normal text-slate-500">Maximum {LIMITS.archiveBytes / (1024 * 1024)} MiB. No nested ZIPs.</span>
        </label>
        <button type="button" disabled={!archive || busy} onClick={scan} className={actionButtonClass("review")}>Inspect ZIP</button>
      </div>
      {progress && <p role="status" className="text-sm text-slate-600">{progress}</p>}
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">{error}</p>}
      {inventory && (
        <div ref={reviewRef} className="space-y-4 rounded-xl border border-slate-200 p-4">
          <h3 className="text-lg font-bold text-[#001F3F]">2. Review movement file</h3>
          <p className="text-sm text-slate-700">{candidates.length} movement-file candidate(s) · {rows.filter(r => /\.pdf$/i.test(r.path) && r.status === "ready").length} unique PDFs · {rows.filter(r => r.status === "duplicate").length} exact duplicate files.</p>
          {archiveBlocked && <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            The archive must be corrected before movement review. {nested && "Nested ZIPs are not allowed."}
            {inventory.errors.map((message, i) => <p key={i}>{message}</p>)}
          </div>}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <label className="block text-sm font-semibold text-slate-700 md:col-span-2 xl:col-span-3">Movement file (CSV, XLS or XLSX; max 4 MiB)
              <select value={entryPath} disabled={busy || archiveBlocked} onChange={e => chooseCandidate(e.target.value, suggestions)} className={control}>
                <option value="">Select inspected entry</option>
                {candidates.map(row => <option key={row.path} value={row.path}>{row.path}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold text-slate-700">Bank account
              <select value={account} disabled={busy || archiveBlocked} onChange={e => { setAccount(e.target.value); clearSelectedReview(); }} className={control}>
                <option value="">Select EUR account</option>
                {eurAccounts.map(a => <option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold text-slate-700">Accounting month
              <input type="month" value={month} disabled={busy || archiveBlocked || Boolean(period)} onChange={e => { setMonth(e.target.value); setOpening(""); setClosing(""); setFromManifest(false); clearSelectedReview(); }} className={control} />
            </label>
            <label className="block text-sm font-semibold text-slate-700">Opening balance
              <input type="number" step="0.01" value={opening} disabled={busy || archiveBlocked} onChange={e => { setOpening(e.target.value); setFromManifest(false); clearSelectedReview(); }} className={control} />
            </label>
            <label className="block text-sm font-semibold text-slate-700">Closing balance
              <input type="number" step="0.01" value={closing} disabled={busy || archiveBlocked} onChange={e => { setClosing(e.target.value); setFromManifest(false); clearSelectedReview(); }} className={control} />
            </label>
          </div>
          {candidates.length === 0 && !archiveBlocked && <p role="alert" className="text-sm text-amber-900">No eligible movement file was found. Select a ZIP containing a CSV, XLS or XLSX file up to 4 MiB.</p>}
          {eurAccounts.length === 0 && <p role="alert" className="text-sm text-amber-900">No EUR account is available for ZIP review.</p>}
          {fromManifest && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Proposed month and balances from matching package metadata. Compare them with the original statement before reviewing.</p>}
          <p className="text-sm text-slate-600">Confirm the movement file, account, month and statement balances. Review checks existing references and balances without saving anything.</p>
          <button type="button" disabled={!selected || !account || !month || busy || archiveBlocked} onClick={review} className={actionButtonClass("review")}>Review selected month</button>
          <details className="rounded-lg border border-slate-200 p-3 text-sm">
            <summary className="cursor-pointer font-medium">Original evidence and package files ({otherEntries.length})</summary>
            <ul className="mt-2 max-h-56 space-y-1 overflow-auto">
              {otherEntries.map(row => <li key={row.path} className="break-all text-slate-700">{row.path} — {row.kind === "Package manifest" && row.status === "ready" ? "package metadata only" : row.status === "ready" ? "evidence candidate only" : row.status}</li>)}
            </ul>
            <p className="mt-2 text-xs text-slate-600">File names are hints only. PDF and supporting files remain in the browser; their relationship to the movements is not verified or saved.</p>
          </details>
        </div>
      )}
      {results.length > 0 && (
        <div className="space-y-3" aria-live="polite">
          <h3 className="font-semibold text-[#001F3F]">Reviewed movement files</h3>
          {results.map(r => (
            <article key={r.entryPath} className="space-y-2 rounded-xl border border-slate-200 p-4">
              <p className="break-all font-medium">{r.entryPath} · {r.month} · {accounts.find(a => a.id === r.accountId)?.name ?? "Selected account"}</p>
              <p className="text-sm">{r.count} movements · Credits {number(r.creditCents)} · Debits {number(r.debitCents)}</p>
              <p className="text-sm">Entered opening {number(r.openingCents)} · Calculated closing {number(r.calculatedClosingCents)} · Entered closing {number(r.closingCents)}</p>
              <p className="text-sm">Balance check: {r.balanceStatus.replaceAll("_", " ")} · Accounting period: {r.periodStatus.replaceAll("_", " ")}</p>
              <p className="text-sm">Existing exact references: {r.exactExisting} · Conflicting references: {r.conflictingExisting} · Repeated in file: {r.repeatedReferences}</p>
              <p className="text-sm">Existing movement statements: {r.movementStatements} · Evidence-only statement records: {r.evidenceOnlyStatements}</p>
              <p className="text-sm">Outside month: {r.outsideMonth} transaction date(s), {r.valueDateOutsideMonth} value date(s) · Missing references: {r.missingReference}</p>
              {r.blockers.length > 0 || overlapping(r) ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <strong>Review required</strong>
                  {r.blockers.map(b => <p key={b}>{b}</p>)}
                  {overlapping(r) && <p>Another reviewed file has the same month or overlapping references for this account.</p>}
                </div>
              ) : <p className="text-sm font-semibold text-emerald-800">Ready for further review (not approved or imported).</p>}
              {r.affectedReferences.length > 0 && <details className="text-sm"><summary>Existing reference examples</summary><p className="mt-1 break-all">{r.affectedReferences.join(", ")}</p></details>}
              <button type="button" disabled className={actionButtonClass("confirm")}>Approve &amp; import — locked</button>
              <p className="text-xs text-slate-500">Results are a read-only snapshot, not authorization. No statement, ledger, evidence or period is changed.</p>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
