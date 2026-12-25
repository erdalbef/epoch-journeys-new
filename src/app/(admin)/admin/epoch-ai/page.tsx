import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BriefcaseBusiness, Calculator, FileText, ReceiptText, ShieldCheck, Sparkles } from "lucide-react";
import EpochAiSuite from "@/components/admin/epoch-ai/EpochAiSuite";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";

export const metadata: Metadata = {
  title: "Epoch AI | Epoch Journeys Admin",
  robots: { index: false, follow: false },
};

const workspaces = [
  { title: "Add a supplier with Epoch AI", detail: "Start with a name, email or document. Review services and possible duplicates before saving.", href: "/admin/suppliers#epoch-ai-supplier", icon: Sparkles },
  { title: "Hotel Procurement", detail: "Hotel research, supplier inquiries and delivery history.", href: "/admin/epoch-ai/hotel-procurement", icon: BriefcaseBusiness },
  { title: "Prepare a new quote with Epoch AI", detail: "Check the itinerary and Supplier CRM rates, then review the draft in the quote builder.", href: "/admin/quotes/new?prepare=epoch-ai", icon: Calculator },
  { title: "Intelligent Financial Import", detail: "Inspect invoices, receipts, payment proofs and ZIP archives. Identify exact duplicates and preserve proof references.", href: "/admin/finance/intelligent-import", icon: ReceiptText },
  { title: "Finance Dashboard", detail: "Financial records, balances, expenses and reports.", href: "/admin/finance", icon: FileText },
];

export default function EpochAiPage() {
  return (
    <div className="mx-auto max-w-[1600px] space-y-7 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
      <section aria-labelledby="epoch-ai-title" className="overflow-hidden rounded-[1.75rem] border border-[#203D5E] bg-gradient-to-br from-[#132F50] to-[#0B1F3A] p-6 text-white shadow-lg sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#927442] bg-[#26394D] text-[#E4C37C]"><Sparkles aria-hidden="true" className="h-6 w-6" /></span>
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#E4C37C]">Epoch Journeys</p>
                <h1 id="epoch-ai-title" className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">Epoch AI</h1>
              </div>
            </div>
            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-slate-200">Your pilgrimage development, supplier research and financial review workspace.</p>
          </div>
          <Link href="/admin/dashboard" className={actionButtonClass("secondary") + " focus-visible:ring-2 focus-visible:ring-white"}>Executive Dashboard</Link>
        </div>
        <div className="mt-5 flex items-start gap-2 border-t border-white/15 pt-4 text-sm leading-relaxed text-slate-200">
          <ShieldCheck aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-[#E4C37C]" />
          <p>Review and prepare first. Existing confirmation requirements and data-sharing notices remain in place.</p>
        </div>
      </section>

      <section aria-labelledby="epoch-ai-workspaces">
        <div className="mb-4">
          <h2 id="epoch-ai-workspaces" className="text-xl font-semibold tracking-tight text-[#0B1F3A]">Specialist workspaces</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {workspaces.map((workspace) => {
            const Icon = workspace.icon;
            return (
              <Link key={workspace.href} href={workspace.href} className="group flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-[#AE8C4D] hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1F3A]">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F5EFE3] text-[#795820]"><Icon aria-hidden="true" className="h-5 w-5" /></span>
                <h3 className="mt-4 font-semibold leading-snug text-[#0B1F3A]">{workspace.title}</h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-slate-600">{workspace.detail}</p>
                <span className={actionButtonClass("review") + " mt-4 w-full"}>Open workspace <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" /></span>
              </Link>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="passenger-list-title" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 id="passenger-list-title" className="font-semibold text-[#0B1F3A]">Passenger list to Excel</h3>
        <p className="my-3 text-sm text-slate-600">Read a roster image on this device and review passenger details before saving an Excel file.</p>
        <a href="/admin/epoch-ai/passenger-list" target="_blank" rel="noopener noreferrer" className={actionButtonClass("review")}>
          Open passenger converter <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </a>
      </section>

      <EpochAiSuite />
    </div>
  );
}
