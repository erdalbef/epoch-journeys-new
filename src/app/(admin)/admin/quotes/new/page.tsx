import Link from "next/link";
import { Orbits } from "@/components/admin/operations/OperationsArt";
import { notFound, redirect } from "next/navigation";
import { getServerSession } from "next-auth";

import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { getToursForQuoteForm } from "@/lib/quote-queries";
import QuoteCreateForm from "@/components/quotes/QuoteCreateForm";
import { buildQuoteRequestHandoff, requestDraftSelection } from "@/lib/quotes/quoteRequestHandoff";

export default async function NewQuotePage({searchParams}: {
  searchParams: Promise<{ tourId?: string; requestId?: string; prepare?:string }>;
}) {
  const session = await getServerSession(authOptions);

  if (!session?.user || session.user.role !== "ADMIN") {
    redirect("/admin-login");
  }

  const { tourId, requestId, prepare } = await searchParams;
  const guided = prepare === "epoch-ai";
  const [tours, request] = await Promise.all([
    getToursForQuoteForm(),
    requestId ? db.customTourRequest.findUnique({
      where: { id: requestId },
      include: { quotes: { ...requestDraftSelection, take: 1 } },
    }) : null,
  ]);
  if (requestId && !request) notFound();
  const draft = request?.quotes[0];
  if (draft) redirect(`/admin/quotes/${draft.id}/edit`);

  const selectedTourId = request ? request.tourId : tourId;
  const selectedTour = tours.find(tour => tour.id === selectedTourId);
  const sourceRequest = request ? buildQuoteRequestHandoff(request, selectedTour?.title) : undefined;

  /*
   * AGENT MASTER DATA
   *
   * Permanent agency/contact/billing information is loaded
   * here once and passed into the quotation builder.
   *
   * The quotation should not require staff to repeatedly
   * type information already stored in the Agent master.
   */
  const agents = await db.user.findMany({
    where: {
      role: "AGENT",
      approved: true,
      status: "ACTIVE",
    },

    select: {
      id: true,

      // Agent identity
      agentCode: true,
      fullName: true,
      email: true,
      phone: true,
      travelAgency: true,
      website: true,

      // Commercial information
      commissionRate: true,
      partnerType: true,

      // Permanent billing / legal information
      billingCompanyName: true,
      billingCompanyRegNo: true,
      billingTaxNumber: true,
      billingVatNumber: true,

      billingAddress: true,
      billingCity: true,
      billingState: true,
      billingPostalCode: true,
      billingCountry: true,

      billingContactName: true,
      billingEmail: true,
      billingEmailSecondary: true,
      billingPhone: true,
    },

    orderBy: [
      {
        travelAgency: "asc",
      },
      {
        fullName: "asc",
      },
      {
        email: "asc",
      },
    ],
  });

  return (
    <div className="mx-auto max-w-7xl p-3 sm:p-6">
      {guided?<header className="relative isolate mb-5 overflow-hidden rounded-[20px] bg-gradient-to-br from-[#122f62] via-[#362994] to-[#7341c5] p-6 text-white shadow-sm sm:p-8">
        <Orbits/>
        <div className="relative space-y-3 md:max-w-[62%]">
          <p className="text-xs font-bold uppercase tracking-[.17em] text-amber-200">Epoch AI · Tour planning</p>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Intelligent Quotation Builder</h1>
          <p className="text-sm leading-6">Prepare an agency NET quotation. Review supplier costs, complimentary places and pricing before sharing.</p>
        </div>
      </header>:<div className="mb-6">
        <h1 className="text-2xl font-semibold">
          Create Quote
        </h1>

        <p className="text-sm text-gray-600">
          Prepare a B2B quotation using the selected agent&apos;s master data,
          requested itinerary, supplier costs, and NET pricing.
        </p>
      </div>}
      {tourId&&!request&&!selectedTour&&<p role="status" className="mb-4 rounded-lg bg-amber-50 p-4 text-amber-950">
        This tour is unavailable for quotation. Check its quotation settings before selecting a different tour.</p>}

      {sourceRequest && (
        <section className="mb-6 rounded-xl border border-blue-200 bg-blue-50 p-5" aria-label="Source quote request">
          <h2 className="font-semibold text-[#001F3F]">Quote Request {sourceRequest.reference}</h2>
          <Link className="mt-1 inline-block text-sm font-medium underline" href={`/admin/custom-requests/${sourceRequest.id}`}>
            Open original request
          </Link>
          {sourceRequest.details.length > 0 && (
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {sourceRequest.details.map(({ label, value }) => (
                <div key={label} className="min-w-0">
                  <dt className="text-slate-600">{label}</dt>
                  <dd className="whitespace-pre-wrap break-words font-medium">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {!selectedTour && (
            <p className="mt-4 text-sm">Select a tour to use the Epoch AI draft, or enter the bespoke itinerary and costs manually.</p>
          )}
          {sourceRequest.needsGroupReview && (
            <p className="mt-3 text-sm font-semibold text-amber-900">Review the paying and complimentary pilgrim counts before quoting.</p>
          )}
          {!agents.some(agent => agent.id === sourceRequest.agentId) && (
            <p className="mt-3 text-sm font-semibold text-amber-900">The requesting agent must be active and approved before this quote can be saved.</p>
          )}
        </section>
      )}

      <QuoteCreateForm
        key={sourceRequest?.id ?? selectedTour?.id ?? "new"}
        tours={tours}
        agents={agents}
        initialTourId={selectedTour?.id}
        guided={guided}
        sourceRequest={sourceRequest}
      />
    </div>
  );
}