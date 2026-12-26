import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  BookOpenCheck,
  BriefcaseBusiness,
  Calculator,
  CalendarDays,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  FileText,
  Headphones,
  Landmark,
  PlaneTakeoff,
  ReceiptText,
  Sparkles,
  TrendingUp,
  UserCheck,
  Users,
} from "lucide-react";
import { OperationStatus } from "@prisma/client";

import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { pendingQuoteRequests } from "@/lib/quotes/quoteRequestHandoff";
import { loadExecutiveFinance } from "@/lib/dashboard/executiveFinanceData";
import { formatNativeMoney } from "@/lib/dashboard/executiveFinance";
import type { MonetarySummary, CurrencyTotal } from "@/lib/dashboard/executiveFinance";

const money = (value: number, currency: string) =>
  /^[A-Z]{3}$/.test(currency) && Number.isFinite(value)
    ? new Intl.NumberFormat("en-GB", {
        style: "currency", currency,
        currencyDisplay: currency === "EUR" ? "symbol" : "code",
        minimumFractionDigits: 2, maximumFractionDigits: 2,
      }).format(value)
    : "Amount unavailable";

const moneyList = (values: CurrencyTotal[]) =>
  values.length ? values.map(formatNativeMoney).join(" · ") : "—";

function summaryText(summary: MonetarySummary) {
  if (!summary.values.length) return summary.excluded ? "Unavailable" : "No records";
  return moneyList(summary.values);
}

const shortDate = (value: Date) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(value);

export default async function AdminDashboardPage() {
  const session =
    await getServerSession(
      authOptions
    );

  if (
    !session?.user ||
    session.user.role !== "ADMIN"
  ) {
    redirect("/admin-login");
  }

  const now = new Date();

  const in90Days =
    new Date(now);

  in90Days.setDate(
    in90Days.getDate() + 90
  );

  const [
    finance,
    confirmedBookings,
    pendingBookings,
    confirmedGuests,
    pendingAgents,
    notReadyBookings,
    draftQuotes,
    openRequests,
    openSupport,
    upcomingDepartures,
    recentBookings,
  ] = await Promise.all([
    loadExecutiveFinance(),

    db.booking.count({
      where: { status: "CONFIRMED" },
    }),

    db.booking.count({
      where: { status: "PENDING" },
    }),

    db.booking.aggregate({
      where: { status: "CONFIRMED" },
      _sum: { numberOfGuests: true },
    }),

    db.user.count({
      where: {
        role: "AGENT",
        approved: false,
      },
    }),

    db.booking.count({
      where: {
        OR: [
          {
            operationControl: null,
          },

          {
            operationControl: {
              status: {
                in: [
                  OperationStatus.PENDING,
                  OperationStatus.IN_PROGRESS,
                ],
              },
            },
          },
        ],
      },
    }),

    db.quote.count({
      where: {
        status: "DRAFT",
      },
    }),

    db.customTourRequest.count({ where: pendingQuoteRequests }),

    db.supportMessage.count({
      where: {
        status: "OPEN",
      },
    }),

    db.departureDate.findMany({
      where: {
        date: {
          gte: now,
          lte: in90Days,
        },

        status: {
          in: [
            "AVAILABLE",
            "EARLY_BOOKING",
          ],
        },
      },

      take: 6,

      orderBy: {
        date: "asc",
      },

      include: {
        tour: {
          select: {
            title: true,
          },
        },
      },
    }),

    db.booking.findMany({
      take: 6,

      orderBy: {
        createdAt: "desc",
      },

      select: {
        id: true,
        bookingReference: true,
        tourTitleSnapshot: true,
        agencyNameSnapshot: true,
        customerName: true,
        status: true,
        grossAmount: true,
        currency: true,
        numberOfGuests: true,
        createdAt: true,
      },
    }),
  ]);

  const guests = confirmedGuests._sum.numberOfGuests ?? 0;

  const priorities = [
    {
      label:
        "Operations requiring attention",

      count:
        notReadyBookings,

      href:
        "/admin/bookings?operation=not-ready",

      detail:
        "Bookings not yet operationally ready",

      tone:
        "red",

      icon:
        AlertTriangle,
    },

    {
      label:
        "Pending agent approvals",

      count:
        pendingAgents,

      href:
        "/admin/agents",

      detail:
        "Partners waiting for access",

      tone:
        "amber",

      icon:
        UserCheck,
    },

    {
      label:
        "Draft quotes",

      count:
        draftQuotes,

      href:
        "/admin/quotes",

      detail:
        "Quotes still being prepared",

      tone:
        "blue",

      icon:
        FileText,
    },

    {
      label:
        "Open support requests",

      count:
        openSupport,

      href:
        "/admin/support",

      detail:
        "Agent questions awaiting action",

      tone:
        "amber",

      icon:
        Headphones,
    },
  ];

  const toneClasses:
    Record<
      string,
      string
    > = {
    red:
      "border-red-300 bg-red-50 text-red-950",

    amber:
      "border-amber-300 bg-amber-50 text-amber-950",

    blue:
      "border-blue-300 bg-blue-50 text-blue-950",

    clear:
      "border-emerald-200 bg-emerald-50 text-emerald-950",
  };

  // Presentation-only summary of the existing query results. No AI request is made.
  const firstPriority = notReadyBookings > 0
    ? "Review operational readiness before upcoming departures."
    : openRequests > 0
      ? "Review the outstanding quotation requests."
      : pendingAgents > 0
        ? "Review partner access requests."
        : openSupport > 0
          ? "Review open support requests."
          : draftQuotes > 0
            ? "Review quotations still in preparation."
            : "No items are queued in the five monitored priority categories.";

  const quoteRequest = {
    label: "Quote requests",
    count: openRequests,
    href: openRequests > 0 ? "/admin/custom-requests?status=pending" : "/admin/custom-requests",
    detail: "Awaiting a linked quotation",
    tone: "amber",
    icon: FileText,
  };

  const financialMetrics = finance ? [
    {
      label: "Recorded customer receipts", summary: finance.received,
      detail: "Received payments, including direct tour/group receipts. Gross receipts, not revenue.",
      icon: CircleDollarSign, href: "/admin/payments",
    },
    {
      label: "Approved supplier balance", summary: finance.supplierBalance,
      detail: "Positive stored balances; includes approved deposits and proformas. Excludes cancelled items and credit notes.",
      icon: ReceiptText, href: "/admin/supplier-payables",
    },
    {
      label: "Stored bank balance", summary: finance.bank.stored,
      detail: "Active accounts only. Stored balance, not a verified bank statement.",
      icon: Landmark, href: "/admin/finance/reports/cash-bank",
    },
    {
      label: "Confirmed booking value", summary: finance.confirmedBookingValue,
      detail: "Gross value of confirmed bookings only.",
      icon: TrendingUp, href: "/admin/bookings",
    },
  ] : [];


  return (
    <div className="mx-auto max-w-[1600px] space-y-8 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
      <section aria-labelledby="executive-dashboard-title" className="overflow-hidden rounded-[1.75rem] border border-[#203D5E] bg-[#0B1F3A] text-white shadow-lg">
        <div className="grid gap-0 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,.9fr)]">
          <div className="flex flex-col justify-center bg-gradient-to-br from-[#122f62] via-[#18448a] to-[#087089] p-6 sm:p-8">
            <div className="mb-5 flex items-center gap-3">
              <span className="h-7 w-1 rounded-full bg-[#D1AD63]" aria-hidden="true" />
              <span className="text-xs font-semibold uppercase tracking-[0.22em] text-[#E4C37C]">Epoch Journeys</span>
            </div>
            <h1 id="executive-dashboard-title" className="text-3xl font-semibold tracking-tight sm:text-4xl">Executive Dashboard</h1>
            <p className="mt-3 break-words text-lg text-slate-200">
              Welcome{session.user.name ? `, ${session.user.name}` : ""}.
            </p>
            <p className="mt-2 text-sm text-slate-300">{shortDate(now)} · Business and operational overview</p>
            <div className="mt-7 flex flex-wrap gap-2">
              <Link href="/admin/operations" className={actionButtonClass("secondary") + " focus-visible:ring-2 focus-visible:ring-white"}>Tour Operations</Link>
              <Link href="/admin/quotes/new" className={actionButtonClass("review") + " focus-visible:ring-2 focus-visible:ring-white"}>Create Quote <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
              <Link href="/admin/tours/create" className={actionButtonClass("review") + " focus-visible:ring-2 focus-visible:ring-white"}>Add Tour</Link>
            </div>
          </div>

          <div className="border-t border-white/10 bg-gradient-to-br from-[#193478] to-[#562ca1] p-5 sm:p-6 xl:border-l xl:border-t-0">
            <div className="flex h-full flex-col justify-between rounded-2xl border border-white/20 bg-indigo-950/40 p-5 sm:p-6">
              <div>
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#927442] bg-[#26394D] text-[#E4C37C]">
                    <Sparkles aria-hidden="true" className="h-6 w-6" />
                  </span>
                  <div>
                    <h2 className="text-xl font-semibold text-[#E4C37C]">Epoch AI</h2>
                    <p className="text-xs font-medium text-slate-300">Executive briefing</p>
                  </div>
                </div>
                <p className="mt-5 text-base font-medium leading-relaxed text-white">{firstPriority}</p>
                <p className="mt-2 text-xs leading-relaxed text-slate-300">Based on recorded dashboard counts. No AI analysis or external transmission runs automatically here.</p>
              </div>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <Link href="/admin/epoch-ai" className={actionButtonClass("review") + " focus-visible:ring-2 focus-visible:ring-white"}>
                  Open Epoch AI <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
                <Link href="/admin/finance/intelligent-import" className={actionButtonClass("review") + " focus-visible:ring-2 focus-visible:ring-white"}>
                  Financial import <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="admin-priorities">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="admin-priorities" className="text-xl font-semibold tracking-tight text-[#0B1F3A]">Needs attention</h2>
            <p className="mt-1 text-sm text-slate-600">Open reviews and pending work across your business.</p>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
          {[...priorities.slice(0, 1), quoteRequest, ...priorities.slice(1)].map((item) => {
            const Icon = item.icon;
            const hasPending = item.count > 0;
            return (
              <Link key={item.label} href={item.href} className={`group flex min-w-0 flex-col rounded-2xl border p-4 shadow-sm transition hover:border-[#AE8C4D] hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1F3A] ${toneClasses[hasPending ? item.tone : "clear"]}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-current/15 bg-white/80"><Icon aria-hidden="true" className="h-5 w-5" /></span>
                  <span className="text-4xl font-semibold tracking-tight tabular-nums">{item.count}</span>
                </div>
                <h3 className="mt-3 text-sm font-semibold leading-snug text-slate-950">{item.label}</h3>
                <p className="mt-1 flex-1 text-xs leading-relaxed text-slate-700">{item.detail}</p>
                <p className="mt-3 flex items-center gap-1.5 text-xs font-semibold">
                  {hasPending ? <Clock3 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> : <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
                  {hasPending ? "Review required" : "No pending items"}
                </p>
                <span className={actionButtonClass(hasPending ? "review" : "secondary") + " mt-3 w-full"}>
                  {hasPending ? "Review" : "View records"} <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0" />
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="performance-overview">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="performance-overview" className="text-xl font-semibold tracking-tight text-[#0B1F3A]">Financial &amp; booking overview</h2>
            <p className="mt-1 text-sm text-slate-600">All recorded periods · native currencies shown separately · not a reconciled financial statement.</p>
          </div>
          <Link href="/admin/finance" className={actionButtonClass("review")}>Finance Center <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
        </div>

        {!finance ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-5">
            <div className="flex items-start gap-3 text-amber-950">
              <AlertTriangle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0" />
              <div><p className="font-semibold">Financial indicators unavailable</p><p className="mt-1 text-sm">A verified read-only snapshot could not be loaded. No fallback figures are shown.</p></div>
            </div>
            <Link href="/admin/finance" className={actionButtonClass("review")}>Review Finance Center</Link>
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {financialMetrics.map((item) => {
                const Icon = item.icon;
                return (
                  <Link key={item.label} href={item.href} className="group min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-[#AE8C4D] hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1F3A]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F5EFE3] text-[#795820]"><Icon aria-hidden="true" className="h-5 w-5" /></span>
                      <ArrowRight aria-hidden="true" className="h-4 w-4 text-slate-500 transition group-hover:translate-x-0.5" />
                    </div>
                    <p className="mt-4 text-sm font-medium text-slate-600">{item.label}</p>
                    <div className="mt-1 space-y-1 break-words text-2xl font-semibold tracking-tight text-[#0B1F3A] tabular-nums">
                      {item.summary.values.length ? item.summary.values.map((value) => (
                        <p key={value.currency}>{formatNativeMoney(value)}</p>
                      )) : <p>{summaryText(item.summary)}</p>}
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-600">{item.summary.count.toLocaleString("en-GB")} records · {item.detail}</p>
                    {item.summary.excluded > 0 && <p className="mt-2 text-xs font-semibold text-amber-800">{item.summary.excluded} invalid amount/currency records excluded; review required.</p>}
                  </Link>
                );
              })}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <FinanceMiniStat label="Receipts without booking" summary={finance.unlinked} href="/admin/payments" icon={CircleDollarSign} detail="Included in recorded customer receipts." />
              <FinanceMiniStat label="Confirmed booking balance" summary={finance.confirmedBookingBalance} href="/admin/finance/reports/accounts-receivable" icon={Clock3} detail="Positive recorded amount due; not the full customer invoice balance." />
              <FinanceMiniStat label="Marked overdue supplier balance" summary={finance.supplierOverdue} href="/admin/supplier-payables" icon={ReceiptText} detail="Included in approved supplier balance." />
              <FinanceMiniStat label="Approved expenses awaiting payment" summary={finance.expensePending} href="/admin/finance/expenses" icon={Banknote} detail="Separate expense records; not added to payables." />
            </div>

            <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="font-semibold text-[#0B1F3A]">Financial review</h3>
              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <div className={`min-w-0 rounded-xl border p-4 ${finance.bank.accountsWithDifference || finance.bank.notCompared ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-slate-50"}`}>
                  <div className="flex items-start gap-2">
                    <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-800" />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-900">Bank balance consistency</p>
                      {finance.bank.compared > 0 ? (
                        <>
                          <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                            <div><dt className="text-xs text-slate-600">Ledger-calculated closing</dt><dd className="break-words font-semibold tabular-nums">{moneyList(finance.bank.calculated)}</dd></div>
                            <div><dt className="text-xs text-slate-600">Stored balance (compared accounts)</dt><dd className="break-words font-semibold tabular-nums">{moneyList(finance.bank.comparedStored)}</dd></div>
                          </dl>
                          <p className="mt-3 text-sm font-semibold text-slate-900">{finance.bank.accountsWithDifference ? `${finance.bank.accountsWithDifference} account(s) differ · ${moneyList(finance.bank.differences)}` : "No difference in compared accounts"}</p>
                          <p className="mt-1 text-xs leading-relaxed text-slate-600">Opening balance plus posted movements, excluding opening-balance transactions. Differences are absolute per account; this is not bank reconciliation.</p>
                        </>
                      ) : <p className="mt-2 text-sm text-slate-600">No comparable active account records.</p>}
                      {finance.bank.notCompared > 0 && <p className="mt-2 text-xs font-semibold text-amber-900">{finance.bank.notCompared} account(s) not compared due to invalid amounts or currency mismatch.</p>}
                      <Link href="/admin/finance/reports/cash-bank" className={actionButtonClass("review") + " mt-3"}>Review cash &amp; bank <ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
                    </div>
                  </div>
                </div>

                <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <p className="font-semibold text-slate-900">Receipt &amp; invoice review</p>
                  <p className="mt-2 break-words text-sm font-semibold text-slate-900">{finance.receiptsWithoutMarkedReconciliation.count} received payment(s) without a matching posted receipt marked reconciled</p>
                  {finance.receiptsWithoutMarkedReconciliation.count > 0 && <p className="mt-1 text-sm tabular-nums">{summaryText(finance.receiptsWithoutMarkedReconciliation)}</p>}
                  {finance.receiptsWithoutMarkedReconciliation.excluded > 0 && <p className="mt-1 text-xs font-semibold text-amber-800">Some receipt amounts excluded; review payment currencies and values.</p>}
                  <dl className="mt-3 grid gap-2 border-t border-slate-200 pt-3 text-sm sm:grid-cols-2">
                    <div><dt className="text-xs text-slate-600">Issued/sent invoice value</dt><dd className="break-words font-semibold tabular-nums">{summaryText(finance.issuedInvoices)}</dd></div>
                    <div><dt className="text-xs text-slate-600">Invoice-recorded paid</dt><dd className="break-words font-semibold tabular-nums">{summaryText(finance.invoiceRecordedPaid)}</dd></div>
                  </dl>
                  {(finance.issuedInvoices.excluded > 0 || finance.invoiceRecordedPaid.excluded > 0) && <p className="mt-1 text-xs font-semibold text-amber-800">Some invoice amounts excluded; review document currencies and values.</p>}
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">Invoice-recorded paid amounts and received payments have different record scopes. Verify links and reconciliation before drawing financial conclusions.</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Link href="/admin/payments" className={actionButtonClass("review")}>Review payments</Link>
                    <Link href="/admin/finance/sales-documents" className={actionButtonClass("secondary")}>Sales documents</Link>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <MiniStat label="Confirmed bookings" value={confirmedBookings} icon={CheckCircle2} />
          <MiniStat label="Pending bookings" value={pendingBookings} icon={Clock3} />
          <MiniStat label="Confirmed pilgrims" value={guests} icon={Users} />
        </div>
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.12fr)_minmax(0,.88fr)]">
        <section aria-labelledby="departure-overview" className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <h2 id="departure-overview" className="font-semibold text-[#0B1F3A]">Upcoming departures</h2>
              <p className="mt-1 text-sm text-slate-600">Next 90 days · availability and load</p>
            </div>
            <Link href="/admin/tours" className={actionButtonClass("review")}>Manage tours</Link>
          </div>
          <div className="divide-y divide-slate-100">
            {upcomingDepartures.length === 0 ? (
              <EmptyState text="No available departures in the next 90 days." />
            ) : upcomingDepartures.map((departure) => {
              const pct = departure.capacity > 0
                ? Math.min(100, Math.round((departure.bookedSeats / departure.capacity) * 100))
                : 0;
              return (
                <div key={departure.id} className="grid min-w-0 gap-3 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                  <div className="min-w-0">
                    <div className="flex items-start gap-2">
                      <PlaneTakeoff aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[#795820]" />
                      <p className="break-words font-semibold text-slate-900">{departure.tour.title}</p>
                    </div>
                    <p className="mt-1 text-sm text-slate-600">{shortDate(departure.date)} · {departure.bookedSeats}/{departure.capacity || "—"} seats</p>
                    <div className="mt-3 h-2 max-w-md overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-[#B18A47]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <span className="w-fit rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">{departure.status.replaceAll("_", " ")}</span>
                </div>
              );
            })}
          </div>
        </section>

        <section aria-labelledby="quick-actions" className="min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 id="quick-actions" className="font-semibold text-[#0B1F3A]">Quick actions</h2>
          </div>
          <div className="grid gap-3 p-4 sm:grid-cols-2">
            <QuickAction href="/admin/quotes/new" title="Create quote" detail="Build a client or partner proposal" icon={FileText} />
            <QuickAction href="/admin/tours/create" title="Add tour" detail="Create a new sellable pilgrimage" icon={PlaneTakeoff} />
            <QuickAction href="/admin/bookings" title="Manage bookings" detail="Review reservations and pilgrims" icon={BookOpenCheck} />
            <QuickAction href="/admin/payments" title="Record payments" detail="Review collections and balances" icon={Landmark} />
            <QuickAction href="/admin/agents" title="Manage agents" detail="Approvals and partner accounts" icon={Users} />
            <QuickAction href="/admin/accounting" title="Accounting documents" detail="Monthly documents and accountant packages" icon={Calculator} />
            <QuickAction href="/admin/suppliers" title="Supplier CRM" detail="Supplier profiles and commercial records" icon={BriefcaseBusiness} />
            <QuickAction href="/admin/epoch-ai/hotel-procurement" title="Hotel procurement" detail="Research and review supplier inquiries" icon={Sparkles} />
          </div>
        </section>
      </div>

      <section aria-labelledby="recent-bookings" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id="recent-bookings" className="font-semibold text-[#0B1F3A]">Recent bookings</h2>
            <p className="mt-1 text-sm text-slate-600">Latest sales activity across the network.</p>
          </div>
          <Link href="/admin/bookings" className={actionButtonClass("review")}>View all</Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-[#F4F5F7] text-xs font-medium uppercase tracking-wide text-slate-600">
              <tr>
                {["Booking", "Tour", "Partner / Client", "Pilgrims", "Value", "Status"].map((label) => <th key={label} scope="col" className="px-5 py-3">{label}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentBookings.map((booking) => (
                <tr key={booking.id} className="hover:bg-slate-50">
                  <td className="px-5 py-4">
                    <Link href={`/admin/bookings/${booking.id}`} className="font-semibold text-blue-800 underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1F3A]">{booking.bookingReference}</Link>
                    <p className="mt-1 text-xs text-slate-600">{shortDate(booking.createdAt)}</p>
                  </td>
                  <td className="px-5 py-4 font-medium text-slate-800">{booking.tourTitleSnapshot}</td>
                  <td className="px-5 py-4 text-slate-600">{booking.agencyNameSnapshot || booking.customerName || "Direct"}</td>
                  <td className="px-5 py-4 text-slate-600 tabular-nums">{booking.numberOfGuests}</td>
                  <td className="px-5 py-4 font-semibold text-slate-900 tabular-nums">{money(booking.grossAmount, booking.currency)}</td>
                  <td className="px-5 py-4">
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{booking.status}</span>
                  </td>
                </tr>
              ))}
              {recentBookings.length === 0 && <tr><td colSpan={6}><EmptyState text="No bookings yet." /></td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function FinanceMiniStat({ label, summary, href, icon: Icon, detail }: {
  label: string; summary: MonetarySummary; href: string; icon: typeof CalendarDays; detail: string;
}) {
  return (
    <Link href={href} className="group flex min-w-0 items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 transition hover:border-[#AE8C4D] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1F3A]">
      <span className="shrink-0 rounded-lg bg-[#F5EFE3] p-2 text-[#795820]"><Icon aria-hidden="true" className="h-4 w-4" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-xs leading-relaxed text-slate-600">{label}</p>
        <p className="mt-1 break-words font-semibold text-[#0B1F3A] tabular-nums">{summaryText(summary)}</p>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">{summary.count} records · {detail}</p>
        {summary.excluded > 0 && <p className="mt-1 text-xs font-semibold text-amber-800">{summary.excluded} invalid records excluded.</p>}
      </div>
      <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-500" />
    </Link>
  );
}

function MiniStat({ label, value, icon: Icon }: { label: string; value: string | number; icon: typeof CalendarDays }) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
      <span className="shrink-0 rounded-lg bg-[#F5EFE3] p-2 text-[#795820]"><Icon aria-hidden="true" className="h-4 w-4" /></span>
      <div className="min-w-0">
        <p className="text-xs leading-relaxed text-slate-600">{label}</p>
        <p className="mt-1 break-words font-semibold text-[#0B1F3A] tabular-nums">{value}</p>
      </div>
    </div>
  );
}

function QuickAction({ href, title, detail, icon: Icon }: { href: string; title: string; detail: string; icon: typeof CalendarDays }) {
  return (
    <Link href={href} className="group min-w-0 rounded-xl border border-slate-200 bg-white p-4 transition hover:border-[#AE8C4D] hover:bg-[#FBF8F2] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B1F3A]">
      <div className="flex items-center justify-between gap-3">
        <span className="rounded-lg bg-[#F5EFE3] p-2 text-[#795820]"><Icon aria-hidden="true" className="h-4 w-4" /></span>
        <ArrowRight aria-hidden="true" className="h-4 w-4 text-slate-500 transition group-hover:translate-x-0.5" />
      </div>
      <p className="mt-3 text-sm font-semibold text-[#0B1F3A]">{title}</p>
      <p className="mt-1 text-xs leading-relaxed text-slate-600">{detail}</p>
    </Link>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div className="px-5 py-10 text-center text-sm text-slate-600">{text}</div>;
}
