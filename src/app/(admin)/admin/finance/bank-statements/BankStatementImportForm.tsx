"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useState } from "react";
import { useRouter } from "next/navigation";
import BankStatementZipPreview from "./BankStatementZipPreview";
import { toast } from "sonner";

type Account = {
  id: string;
  name: string;
  currency: string;
};

type Props = {
  accounts: Account[];
  period?: { year: number; month: number };
};

export default function BankStatementImportForm({ accounts, period }: Props) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [sourceMode, setSourceMode] = useState<"zip" | "single">("zip");
  const firstDate = period && new Date(Date.UTC(period.year, period.month - 1, 1)).toISOString().slice(0, 10);
  const lastDate = period && new Date(Date.UTC(period.year, period.month, 0)).toISOString().slice(0, 10);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const form = event.currentTarget;
    const formData = new FormData(form);
    if (period) {
      formData.set("accountingYear", String(period.year));
      formData.set("accountingMonth", String(period.month));
    }

    setSubmitting(true);

    try {
      const response = await fetch("/api/admin/finance/bank-statements", {
        method: "POST",
        body: formData,
      });

      const data = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        statement?: {
          id: string;
          importedLines: number;
        };
      } | null;

      if (!response.ok || !data?.success || !data.statement?.id) {
        throw new Error(
          data?.error || "Failed to import bank movements.",
        );
      }

      toast.success(
        `Bank movements imported with ${data.statement.importedLines} line${
          data.statement.importedLines === 1 ? "" : "s"
        }.`,
      );

      router.push(
        `/admin/finance/bank-statements/${data.statement.id}`,
      );

      router.refresh();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to import bank movements.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div>
        <h2 className="mt-1 text-lg font-bold text-[#001F3F]">
          Bank Statement Import
        </h2>
        {period && <p className="mt-1 text-sm font-medium text-slate-700">
          {new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(
            new Date(Date.UTC(period.year, period.month - 1, 1)),
          )}
        </p>}

        <p className="mt-1 text-sm leading-6 text-slate-500">
          {sourceMode === "zip" ? "Inspect a ZIP and check its movements before any import." : "Upload an original movement file for reconciliation. The original file is kept for the monthly Accounting ZIP."}
        </p>
      </div>

      {accounts.length > 0 && (
        <div role="group" aria-label="Bank statement source" className="mt-4 flex flex-wrap gap-2">
          <button type="button" aria-pressed={sourceMode === "zip"} disabled={submitting} onClick={() => setSourceMode("zip")} className={actionButtonClass(sourceMode === "zip" ? "review" : "secondary")}>Bank ZIP package</button>
          <button type="button" aria-pressed={sourceMode === "single"} disabled={submitting} onClick={() => setSourceMode("single")} className={actionButtonClass(sourceMode === "single" ? "review" : "secondary")}>Excel / CSV file</button>
        </div>
      )}
      {accounts.length === 0 ? (
        <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          No active bank or cash accounts are available.
        </div>
      ) : sourceMode === "zip" ? (
        <BankStatementZipPreview accounts={accounts} period={period} />
      ) : (
        <form
          onSubmit={handleSubmit}
          className="mt-5 space-y-4"
        >
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
            <div>
              <label className={labelClass}>
                Bank / Cash Account *
              </label>

              <select
                name="bankAccountId"
                required
                defaultValue=""
                className={inputClass}
              >
                <option value="" disabled>
                  Select account
                </option>

                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} · {account.currency}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelClass}>
                Statement Date *
              </label>

              <input
                name="statementDate"
                type="date"
                defaultValue={lastDate}
                min={firstDate}
                max={lastDate}
                required
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>
                Opening Balance
              </label>

              <input
                name="openingBalance"
                type="number"
                step="0.01"
                className={inputClass}
                placeholder="Optional"
              />
            </div>

            <div>
              <label className={labelClass}>
                Closing Balance
              </label>

              <input
                name="closingBalance"
                type="number"
                step="0.01"
                className={inputClass}
                placeholder="Optional"
              />
            </div>

            <div>
              <label className={labelClass}>
                Currency *
              </label>

              <input
                name="currency"
                defaultValue="EUR"
                maxLength={3}
                required
                className={`${inputClass} uppercase`}
              />
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-[1fr_1fr_auto]">
            <div>
              <label className={labelClass}>
                Movements file *
              </label>

              <input
                name="file"
                type="file"
                accept=".xls,.xlsx,.csv"
                required
                className="block h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 file:mr-4 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1 file:text-xs file:font-semibold"
              />
              <p className="mt-1 text-xs text-slate-500">XLS, XLSX or CSV. Maximum 4 MB.</p>
            </div>

            <div>
              <label className={labelClass}>
                Notes
              </label>

              <input
                name="notes"
                className={inputClass}
                placeholder="Optional statement notes"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={submitting}
                className={actionButtonClass("confirm") + " h-11"}
              >
                {submitting ? "Importing…" : "Import Movements"}
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-5 text-slate-600">
            Recommended headers: <strong>Date</strong>,{" "}
            <strong>Description</strong>, <strong>Reference</strong>,{" "}
            <strong>Debit</strong>, <strong>Credit</strong>, and{" "}
            <strong>Balance</strong>. Alternatively use{" "}
            <strong>Amount</strong> and <strong>Direction</strong> where
            Direction is IN / OUT, CREDIT / DEBIT, or similar.
          </div>
        </form>
      )}
    </section>
  );
}

const labelClass =
  "mb-1.5 block text-sm font-semibold text-slate-700";

const inputClass =
  "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition focus:border-[#8B0000] focus:ring-4 focus:ring-red-50";
