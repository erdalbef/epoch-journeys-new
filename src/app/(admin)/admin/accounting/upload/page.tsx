import Link from "next/link";
import { AccountingCategory } from "@prisma/client";
import {
  ArrowLeft,
  FileUp,
  Info,
} from "lucide-react";

import AccountingDocumentUploadForm from "@/components/admin/accounting/AccountingDocumentUploadForm";
import { loadAccountingUploadOptions } from "@/lib/accounting/accountingUploadOptions";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<{
    year?: string;
    month?: string;
    category?: string;
  }>;
};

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

  const options = await loadAccountingUploadOptions();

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

      <AccountingDocumentUploadForm options={options} defaultYear={defaultYear}
        defaultMonth={defaultMonth} defaultCategory={defaultCategory} />
    </div>
  );
}
