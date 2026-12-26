import type { Metadata } from "next";
import { Orbits } from "@/components/admin/operations/OperationsArt";
import { Church, MapPinned, Files, BedDouble, Wallet, Route, Users } from "lucide-react";
import Link from "next/link";
import { ArrowRight, BriefcaseBusiness, Calculator, FileText, ReceiptText, ShieldCheck, Sparkles } from "lucide-react";
import EpochAiSuite from "@/components/admin/epoch-ai/EpochAiSuite";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";

export const metadata: Metadata = {
  title: "Epoch AI | Epoch Journeys Admin",
  robots: { index: false, follow: false },
};

const sections=[
  ["suppliers","Supplier procurement",BriefcaseBusiness],["planning","Tour planning",Route],
  ["documents","Documents",Files],["finance","Finance",Wallet]
] as const;
const workspaces = [
  { section:"suppliers", title:"Churches & Mass", detail:"Find a parish by date and review private Mass options for the group’s priest.", href:"/admin/epoch-ai/church-planning", icon:Church, tone:"bg-violet-100 text-violet-800" },
  { section:"planning", title:"Tour Operations", detail:"Review itineraries, service coverage and deadlines for each departure.", href:"/admin/operations", icon:MapPinned, tone:"bg-sky-100 text-sky-800" },
  { section:"documents", title:"Tour documents", detail:"Review the checklist, brochure and internal Tour Manager sheet for a specific tour.", href:"/admin/operations?view=documents", icon:Files,tone:"bg-amber-100 text-amber-900" },
  { section:"documents", title:"Passenger list to Excel", detail:"Read a roster image on this device and review passenger details before saving an Excel file.", href:"/admin/epoch-ai/passenger-list",icon:Users,tone:"bg-blue-100 text-blue-800" },
  { section:"suppliers", tone:"bg-emerald-100 text-emerald-800", title: "Add a supplier with Epoch AI", detail: "Start with a name, email or document. Review services and possible duplicates before saving.", href: "/admin/suppliers#epoch-ai-supplier", icon: Sparkles },
  { section:"suppliers", tone:"bg-blue-100 text-blue-800", title: "Hotel Procurement", detail: "Hotel research, supplier inquiries and delivery history.", href: "/admin/epoch-ai/hotel-procurement", icon: BedDouble },
  { section:"planning", tone:"bg-violet-100 text-violet-800", title: "Prepare a new quote with Epoch AI", detail: "Check the itinerary and Supplier CRM rates, then review the draft in the quote builder.", href: "/admin/quotes/new?prepare=epoch-ai", icon: Calculator },
  { section:"finance", tone:"bg-amber-100 text-amber-900", title: "Intelligent Financial Import", detail: "Inspect invoices, receipts, payment proofs and ZIP archives. Identify exact duplicates and preserve proof references.", href: "/admin/finance/intelligent-import", icon: ReceiptText },
  { section:"finance", tone:"bg-emerald-100 text-emerald-800", title: "Finance Dashboard", detail: "Financial records, balances, expenses and reports.", href: "/admin/finance", icon: FileText },
];

export default async function EpochAiPage({searchParams}:{searchParams:Promise<{section?:string}>}) {
  const {section}=await searchParams;
  const active=sections.find(([k])=>k===section)??sections[0];
  return (
    <div className="mx-auto max-w-[1600px] space-y-7 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
      <section aria-labelledby="epoch-ai-title" className="relative isolate overflow-hidden rounded-[20px] bg-gradient-to-br from-[#162a66] via-[#392797] to-[#8048da] p-6 text-white shadow-sm sm:p-8">
        <Orbits/>
        <div className="relative flex flex-wrap items-start justify-between gap-5">
          <div className="min-w-0 md:max-w-[55%]">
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
        <div className="relative mt-5 flex items-start gap-2 text-sm text-white md:max-w-[58%]">
          <ShieldCheck aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-[#E4C37C]" />
          <p>Review drafts before approval. Existing data-sharing notices still apply.</p>
        </div>
      </section>

      <section aria-labelledby="epoch-ai-workspaces">
        <h2 id="epoch-ai-workspaces" className="sr-only">Specialist workspaces</h2>
        <nav aria-label="Specialist workspaces" className="mb-5 flex flex-wrap gap-1 border-b border-slate-200">
          {sections.map(([key,title,Icon])=><Link key={key} aria-current={active[0]===key?"page":undefined}
            href={"/admin/epoch-ai?section="+key} scroll={false}
            className={"inline-flex items-center gap-2 border-b-[3px] px-3 py-3 text-sm font-semibold "+(active[0]===key?"text-violet-800 border-violet-700":"text-slate-700 border-transparent hover:bg-violet-50")}>
            <Icon size={17} aria-hidden/>{title}</Link>)}
        </nav>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {workspaces.filter(w=>w.section===active[0]).map((workspace) => {
            const Icon = workspace.icon;
            return (
              <Link prefetch={false} key={workspace.href} {...(workspace.icon===Users?{target:"_blank",rel:"noopener noreferrer"}:{})} href={workspace.href} className="group flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-violet-400 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1F3A]">
                <span className={"flex h-11 w-11 items-center justify-center rounded-xl "+workspace.tone}><Icon aria-hidden="true" className="h-5 w-5" /></span>
                <h3 className="mt-4 font-semibold leading-snug text-[#0B1F3A]">{workspace.title}</h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-slate-600">{workspace.detail}</p>
                <span className={actionButtonClass("review") + " mt-4 w-full"}>Open workspace <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" /></span>
              </Link>
            );
          })}
        </div>
      </section>

      <EpochAiSuite />
    </div>
  );
}
