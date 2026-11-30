"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { FileUp } from "lucide-react";
import type { AccountingCategory } from "@prisma/client";

import { documentTypes, subcategories } from "@/lib/accounting/accountingUploadFields";
import { accountingCategoryLabels } from "@/lib/accounting/financeDocumentRouting";
import type { AccountingUploadOptions } from "@/lib/accounting/accountingUploadOptions";
import type { AccountingDocumentDraft } from "@/lib/epoch-ai/finance/prepareAccountingDocument";
import type { ExistingAccountingUpload } from "@/lib/accounting/accountingUploadDuplicate";

const accountingCategories = Object.entries(accountingCategoryLabels).map(([value, label], index) => ({
  value, label: `${String(index + 1).padStart(2, "0")} – ${label}`,
}));

export default function AccountingDocumentUploadForm({
  options, defaultYear, defaultMonth, defaultCategory, assisted,
}: {
  options: AccountingUploadOptions;
  defaultYear: number;
  defaultMonth: number;
  defaultCategory: AccountingCategory;
  assisted?: { draft: AccountingDocumentDraft; file: File; onClose: () => void };
}) {
  const { suppliers, tours, bookings, departures, bankAccounts } = options;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState<ExistingAccountingUpload | null>(null);
  const [created, setCreated] = useState("");

  async function saveAssisted(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!assisted || saving || created || duplicate) return;
    const form = new FormData(event.currentTarget);
    form.set("file", assisted.file, assisted.file.name);
    form.set("epochAiApproval", "ADD_ACCOUNTING_DOCUMENT");
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/admin/accounting/documents", { method: "POST", body: form });
      const result = await response.json().catch(() => null);
      if (response.status === 409 && result?.duplicate) {
        setDuplicate(result.duplicate);
      } else if (response.ok && result?.href) {
        setCreated(result.href);
      } else {
        setError(result?.error || "The save could not be verified. Try again to check for an existing upload.");
      }
    } catch {
      setError("The save could not be verified. Try again to check for an existing upload.");
    } finally {
      setSaving(false);
    }
  }

  return (
      <form
        onSubmit={assisted ? (event) => void saveAssisted(event) : undefined}
        action="/api/admin/accounting/documents"
        method="POST"
        encType="multipart/form-data"
        className="space-y-8"
      >
        {assisted && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">{assisted.draft.periodNote}</p>}
        <fieldset disabled={saving || !!duplicate || !!created} className="min-w-0 space-y-8">
        <section className="rounded-2xl border bg-white p-6 shadow-sm">
          <div className="mb-6">
            <h2 className="text-lg font-semibold text-[#0B1F3A]">
              Accounting Classification
            </h2>

            <p className="mt-1 text-sm text-slate-600">
              Define which monthly accountant
              package this document belongs to.
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <label
                htmlFor="year"
                className="text-sm font-semibold text-slate-800"
              >
                Accounting Year *
              </label>

              <input
                id="year"
                name="year"
                type="number"
                min="2000"
                max="2100"
                required
                defaultValue={assisted ? assisted.draft.year ?? "" : defaultYear}
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="month"
                className="text-sm font-semibold text-slate-800"
              >
                Accounting Month *
              </label>

              <select
                id="month"
                name="month"
                required
                defaultValue={assisted ? assisted.draft.month ?? "" : defaultMonth}
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              >
                {assisted && <option value="">Choose a month</option>}
                {Array.from(
                  { length: 12 },
                  (_, index) => {
                    const month =
                      index + 1;

                    const label =
                      new Intl.DateTimeFormat(
                        "en-GB",
                        {
                          month: "long",
                        }
                      ).format(
                        new Date(
                          Date.UTC(
                            2026,
                            index,
                            1
                          )
                        )
                      );

                    return (
                      <option
                        key={month}
                        value={month}
                      >
                        {label}
                      </option>
                    );
                  }
                )}
              </select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="accountingCategory"
                className="text-sm font-semibold text-slate-800"
              >
                Accounting Category *
              </label>

              <select
                id="accountingCategory"
                name="accountingCategory"
                required
                defaultValue={assisted ? assisted.draft.category ?? "" : defaultCategory}
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              >
                {assisted && <option value="">Choose a category</option>}
                {accountingCategories.map(
                  (category) => (
                    <option
                      key={
                        category.value
                      }
                      value={
                        category.value
                      }
                    >
                      {category.label}
                    </option>
                  )
                )}
              </select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="accountingSubcategory"
                className="text-sm font-semibold text-slate-800"
              >
                Subcategory
              </label>

              <input
                id="accountingSubcategory"
                name="accountingSubcategory"
                list="accounting-subcategories"
                defaultValue={assisted?.draft.subcategory ?? ""}
                placeholder="e.g. Hotels / Accommodation"
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              />

              <datalist id="accounting-subcategories">
                {subcategories.map(
                  (subcategory) => (
                    <option
                      key={subcategory}
                      value={subcategory}
                    />
                  )
                )}
              </datalist>

              <p className="mt-1 text-xs text-slate-500">
                Choose a suggested value or enter
                a more specific description.
              </p>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border bg-white p-6 shadow-sm">
          <div className="mb-6">
            <h2 className="text-lg font-semibold text-[#0B1F3A]">
              Document Details
            </h2>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div className="md:col-span-2">
              <label
                htmlFor="title"
                className="text-sm font-semibold text-slate-800"
              >
                Document Title *
              </label>

              <input
                id="title"
                name="title"
                required
                defaultValue={assisted?.draft.title ?? ""}
                placeholder="e.g. Hotel Roma August Invoice"
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="type"
                className="text-sm font-semibold text-slate-800"
              >
                Document Type *
              </label>

              <select
                id="type"
                name="type"
                required
                defaultValue={assisted ? assisted.draft.type ?? "" : "OTHER"}
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              >
                {assisted && <option value="">Choose a document type</option>}
                {documentTypes.map(
                  (type) => (
                    <option
                      key={type.value}
                      value={type.value}
                    >
                      {type.label}
                    </option>
                  )
                )}
              </select>
            </div>

            <div>
              <label
                htmlFor="documentDate"
                className="text-sm font-semibold text-slate-800"
              >
                Document Date
              </label>

              <input
                id="documentDate"
                name="documentDate"
                type="date"
                defaultValue={assisted?.draft.documentDate ?? ""}
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="referenceNumber"
                className="text-sm font-semibold text-slate-800"
              >
                Invoice / Reference Number
              </label>

              <input
                id="referenceNumber"
                name="referenceNumber"
                defaultValue={assisted?.draft.referenceNumber ?? ""}
                placeholder="e.g. INV-2026-4451"
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="file"
                className="text-sm font-semibold text-slate-800"
              >
                File *
              </label>

              {assisted ? (
                <p id="file" className="mt-2 break-all rounded-lg bg-slate-50 p-2 text-sm">{assisted.file.name}</p>
              ) : (
              <>
              <input
                id="file"
                name="file"
                type="file"
                required
                accept=".pdf,.csv,.xls,.xlsx,.doc,.docx,.jpg,.jpeg,.png"
                className="mt-2 block w-full rounded-lg border px-3 py-2 text-sm"
              />

              <p className="mt-1 text-xs text-slate-500">
                PDF, Excel, CSV, Word, JPG or
                PNG. Maximum 15 MB.
              </p>
              </>
              )}
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="description"
                className="text-sm font-semibold text-slate-800"
              >
                Description
              </label>

              <textarea
                id="description"
                name="description"
                defaultValue={assisted?.draft.description ?? ""}
                rows={3}
                placeholder="Optional explanation of the document."
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="notes"
                className="text-sm font-semibold text-slate-800"
              >
                Internal Notes
              </label>

              <textarea
                id="notes"
                name="notes"
                rows={3}
                placeholder="Optional internal accounting notes."
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              />
            </div>
          </div>
        </section>

        <section className="rounded-2xl border bg-white p-6 shadow-sm">
          <div className="mb-6">
            <h2 className="text-lg font-semibold text-[#0B1F3A]">
              Related Records
            </h2>

            <p className="mt-1 text-sm text-slate-600">
              These links are optional for most accounting documents. For
              08 - Trip / Group Documentation, link the file to the relevant
              Booking / Group, Tour or Departure whenever possible so the
              accountant package retains clear operational support.
            </p>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <label
                htmlFor="supplierId"
                className="text-sm font-semibold text-slate-800"
              >
                Supplier
              </label>

              <select
                id="supplierId"
                name="supplierId"
                defaultValue={assisted?.draft.supplierId ?? ""}
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              >
                <option value="">
                  No supplier
                </option>

                {suppliers.map(
                  (supplier) => (
                    <option
                      key={supplier.id}
                      value={supplier.id}
                    >
                      {supplier.name}
                    </option>
                  )
                )}
              </select>
            </div>

            <div>
              <label
                htmlFor="tourId"
                className="text-sm font-semibold text-slate-800"
              >
                Tour
              </label>

              <select
                id="tourId"
                name="tourId"
                defaultValue={assisted?.draft.tourId ?? ""}
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              >
                <option value="">
                  No tour
                </option>

                {tours.map(
                  (tour) => (
                    <option
                      key={tour.id}
                      value={tour.id}
                    >
                      {tour.tourCode
                        ? `${tour.tourCode} – `
                        : ""}
                      {tour.title}
                    </option>
                  )
                )}
              </select>
            </div>

            <div>
              <label
                htmlFor="bookingId"
                className="text-sm font-semibold text-slate-800"
              >
                Booking / Group
              </label>

              <select
                id="bookingId"
                name="bookingId"
                defaultValue={assisted?.draft.bookingId ?? ""}
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              >
                <option value="">
                  No booking
                </option>

                {bookings.map(
                  (booking) => (
                    <option
                      key={booking.id}
                      value={booking.id}
                    >
                      {booking.bookingDisplayCode ??
                        booking.bookingReference}
                      {booking.groupName
                        ? ` – ${booking.groupName}`
                        : ""}
                    </option>
                  )
                )}
              </select>
            </div>

            <div>
              <label
                htmlFor="departureDateId"
                className="text-sm font-semibold text-slate-800"
              >
                Departure
              </label>

              <select
                id="departureDateId"
                name="departureDateId"
                defaultValue={assisted?.draft.departureDateId ?? ""}
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              >
                <option value="">
                  No departure
                </option>

                {departures.map(
                  (departure) => (
                    <option
                      key={departure.id}
                      value={departure.id}
                    >
                      {new Intl.DateTimeFormat(
                        "en-GB",
                        {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        }
                      ).format(
                        new Date(departure.date)
                      )}
                      {" – "}
                      {
                        departure.tour
                          .title
                      }
                    </option>
                  )
                )}
              </select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="bankAccountId"
                className="text-sm font-semibold text-slate-800"
              >
                EUR Bank Account
              </label>

              <select
                id="bankAccountId"
                name="bankAccountId"
                defaultValue={assisted?.draft.bankAccountId ?? ""}
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              >
                <option value="">
                  No bank account
                </option>

                {bankAccounts.map(
                  (account) => (
                    <option
                      key={account.id}
                      value={account.id}
                    >
                      {account.name} –{" "}
                      {account.currency}
                    </option>
                  )
                )}
              </select>
            </div>
          </div>
        </section>

        </fieldset>
        {assisted && (
          <div aria-live="polite" className="space-y-2 text-sm">
            {error && <p role="alert" className="text-red-700">{error}</p>}
            {duplicate && <p className="rounded-lg bg-amber-50 p-3 text-amber-900">
              Already uploaded. <a className="font-semibold underline" href={duplicate.href}>{duplicate.label}</a>
            </p>}
            {created && <p className="rounded-lg bg-emerald-50 p-3 text-emerald-900">
              Accounting document added. <a href={created} className="font-semibold underline">Open Accounting month</a>
            </p>}
          </div>
        )}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          {assisted ? (
            <button type="button" disabled={saving} onClick={assisted.onClose}
              className="rounded-lg border px-5 py-2.5 text-sm font-semibold text-slate-700">
              {created || duplicate ? "Close" : "Cancel"}
            </button>
          ) : (
            <Link href={`/admin/accounting/${defaultYear}/${defaultMonth}`}
              className="rounded-lg border px-5 py-2.5 text-center text-sm font-semibold text-slate-700 hover:bg-slate-50">
              Cancel
            </Link>
          )}
          {!created && !duplicate && <button type="submit" disabled={saving}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#8B0000] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#6f0000] disabled:opacity-50">
            <FileUp className="h-4 w-4" />
            {saving ? "Saving…" : assisted ? "Approve and add to Accounting" : "Upload Document"}
          </button>}
        </div>
      </form>
  );
}
