import Link from "next/link";
import {
  AccountingCategory,
  FinanceDocumentType,
} from "@prisma/client";
import {
  ArrowLeft,
  FileUp,
  Info,
} from "lucide-react";

import { db } from "@/lib/db";
import { accountingCategoryLabels } from "@/lib/accounting/financeDocumentRouting";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{
    year?: string;
    month?: string;
    category?: string;
  }>;
};

const accountingCategories = Object.entries(accountingCategoryLabels).map(([value, label], index) => ({
  value,
  label: `${String(index + 1).padStart(2, "0")} – ${label}`,
}));

const documentTypes = [
  {
    value:
      FinanceDocumentType.EXPENSE_RECEIPT,
    label: "Expense Receipt",
  },
  {
    value:
      FinanceDocumentType.EXPENSE_INVOICE,
    label: "Expense Invoice",
  },
  {
    value:
      FinanceDocumentType.SUPPLIER_INVOICE,
    label: "Supplier Invoice",
  },
  {
    value:
      FinanceDocumentType.SUPPLIER_CREDIT_NOTE,
    label: "Supplier Credit Note",
  },
  {
    value:
      FinanceDocumentType.SUPPLIER_PAYMENT_PROOF,
    label: "Supplier Payment Proof",
  },
  {
    value:
      FinanceDocumentType.CUSTOMER_PAYMENT_PROOF,
    label: "Customer Payment Proof",
  },
  {
    value:
      FinanceDocumentType.CUSTOMER_REFUND_PROOF,
    label: "Customer Refund Proof",
  },
  {
    value:
      FinanceDocumentType.BANK_TRANSFER_PROOF,
    label: "Bank Transfer Proof",
  },
  {
    value:
      FinanceDocumentType.TAX_DOCUMENT,
    label: "Tax Document",
  },
  {
    value:
      FinanceDocumentType.CONTRACT,
    label: "Contract",
  },
  {
    value:
      FinanceDocumentType.AGREEMENT,
    label: "Agreement",
  },
  {
    value:
      FinanceDocumentType.CREDIT_NOTE,
    label: "Credit Note",
  },
  {
    value:
      FinanceDocumentType.INVOICE,
    label: "Invoice",
  },
  {
    value:
      FinanceDocumentType.OTHER,
    label: "Other",
  },
];

const subcategories = [
  // 01 - Bank Statements
  "Bank Statement",

  // 02 - Sales / Income
  "Customer Advances",
  "Customer Payments",
  "Credit Notes",
  "Other Income",

  // 03 - Expenses / Purchases
  "Hotels / Accommodation",
  "Transport / Transfers",
  "Restaurants / Meals",
  "Tour Guides",
  "Excursions",
  "Entrance Fees",
  "Flights",
  "Insurance",
  "Other Supplier Invoice / Receipt",

  // 04 - Cash
  "Cash Receipt",
  "Cash Payment",

  // 05 - Employees / Accountable Persons
  "Employee Travel Expense",
  "Employee-Paid Company Expense",
  "Expense Report / Settlement",
  "Employee Reimbursement Supporting Document",

  // 06 - Owner / Personal Payments
  "Owner-Paid Company Expense",
  "Owner Funds Provided",
  "Owner Reimbursement",

  // 07 - Other Documents
  "Contracts & Agreements",
  "Insurance Document",
  "Loan / Financing",
  "Tax / VAT Document",
  "Legal / Corporate Document",
  "Licence / Registration",
  "Accountant Correspondence",
  "Official Correspondence",
  "Other Accounting Document",

  // 08 - Trip / Group Documentation
  "Tour Itinerary",
  "Tour Proposal / Confirmation",
  "Booking Confirmation",
  "Hotel Confirmation",
  "Transportation Confirmation",
  "Guide / Excursion Confirmation",
  "Restaurant / Meal Confirmation",
  "Entrance / Ticket Confirmation",
  "Voucher",
  "Rooming List",
  "Passport List",
  "Passenger List",
  "Mass / Church Confirmation",
  "Flight / Travel Confirmation",
  "Group Correspondence",
  "Other Trip / Group Supporting Document",

  "Other",
];

function isAccountingCategory(
  value: string | undefined
): value is AccountingCategory {
  if (!value) {
    return false;
  }

  return Object.values(
    AccountingCategory
  ).includes(value as AccountingCategory);
}

export default async function AccountingUploadPage({
  searchParams,
}: PageProps) {
  const query = await searchParams;

  const now = new Date();

  const defaultYear =
    Number(query.year) ||
    now.getFullYear();

  const defaultMonth =
    Number(query.month) ||
    now.getMonth() + 1;

  const defaultCategory =
    isAccountingCategory(
      query.category
    )
      ? query.category
      : AccountingCategory.EXPENSES_PURCHASES;

  const [
    suppliers,
    tours,
    bookings,
    departures,
    bankAccounts,
  ] = await Promise.all([
    db.supplier.findMany({
      where: {
        status: "ACTIVE",
      },

      orderBy: {
        name: "asc",
      },

      select: {
        id: true,
        name: true,
      },
    }),

    db.tour.findMany({
      orderBy: {
        title: "asc",
      },

      select: {
        id: true,
        title: true,
        tourCode: true,
      },
    }),

    db.booking.findMany({
      orderBy: {
        createdAt: "desc",
      },

      take: 200,

      select: {
        id: true,
        bookingReference: true,
        bookingDisplayCode: true,
        groupName: true,
      },
    }),

    db.departureDate.findMany({
      orderBy: {
        date: "desc",
      },

      take: 200,

      select: {
        id: true,
        date: true,

        tour: {
          select: {
            title: true,
          },
        },
      },
    }),

    db.bankAccount.findMany({
      where: {
        isActive: true,
        currency: "EUR",
      },

      orderBy: {
        name: "asc",
      },

      select: {
        id: true,
        name: true,
        currency: true,
      },
    }),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <div>
        <Link
          href={`/admin/accounting/${defaultYear}/${defaultMonth}`}
          className="mb-4 inline-flex items-center gap-2 text-sm font-medium text-slate-600 transition hover:text-[#8B0000]"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Monthly Accounting
        </Link>

        <div className="flex items-center gap-2 text-sm font-semibold text-[#8B0000]">
          <FileUp className="h-4 w-4" />
          Accounting Documents
        </div>

        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[#0B1F3A]">
          Upload Accounting Document
        </h1>

        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">
          Upload and classify a document for
          the monthly accounting package.
          Where relevant, connect the document
          to the supplier, tour, booking,
          departure, or bank account.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-blue-100 bg-blue-50 p-5">
          <div className="flex gap-3">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />

            <div>
              <p className="font-semibold text-blue-900">
                Bank statements
              </p>

              <p className="mt-1 text-sm leading-6 text-blue-800">
                Complete monthly bank statements should continue to use the
                dedicated Bank Statement module. Use this page for supporting
                invoices, receipts, proofs, contracts and other documents.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-amber-100 bg-amber-50 p-5">
          <div className="flex gap-3">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />

            <div>
              <p className="font-semibold text-amber-900">
                07 - Other Documents
              </p>

              <p className="mt-1 text-sm leading-6 text-amber-800">
                Use for contracts, insurance, financing, tax/VAT, legal or
                corporate records, licences, registrations and accountant or
                official correspondence that does not belong in categories
                01-06.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-100 bg-emerald-50 p-5">
          <div className="flex gap-3">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />

            <div>
              <p className="font-semibold text-emerald-900">
                08 - Trip / Group Documentation
              </p>

              <p className="mt-1 text-sm leading-6 text-emerald-800">
                Use for itineraries, confirmations, vouchers, rooming and
                passport lists, Mass confirmations and other operational group
                documents. Link these to the Booking, Tour or Departure whenever
                possible.
              </p>
            </div>
          </div>
        </div>
      </div>

      <form
        action="/api/admin/accounting/documents"
        method="POST"
        encType="multipart/form-data"
        className="space-y-8"
      >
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
                defaultValue={defaultYear}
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
                defaultValue={defaultMonth}
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              >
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
                defaultValue={defaultCategory}
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              >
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
                defaultValue={
                  FinanceDocumentType.OTHER
                }
                className="mt-2 w-full rounded-lg border px-3 py-2.5 text-sm"
              >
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
                defaultValue=""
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
                defaultValue=""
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
                defaultValue=""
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
                defaultValue=""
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
                        departure.date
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
                defaultValue=""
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

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Link
            href={`/admin/accounting/${defaultYear}/${defaultMonth}`}
            className="inline-flex items-center justify-center rounded-lg border px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            Cancel
          </Link>

          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#8B0000] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#6f0000]"
          >
            <FileUp className="h-4 w-4" />
            Upload Document
          </button>
        </div>
      </form>
    </div>
  );
}
