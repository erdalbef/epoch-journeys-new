import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { Role } from "@prisma/client";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { PENDING_HOTEL_CONTACT_NOTE } from "@/lib/epoch-ai/hotelResearchRegistration";
import { readHotelProcurementSchedule } from "@/lib/epoch-ai/hotelProcurementSchedule";
import { resolveScope } from "@/lib/operations/plan";
import { stayIndex, type Selection } from "@/lib/operations/read";
import HotelProcurementPilot from "@/components/admin/epoch-ai/HotelProcurementPilot";

export const dynamic = "force-dynamic";

export default async function EpochTourHotelProcurementPage({
  params, searchParams,
}: {
  searchParams: Promise<Selection>;
  params: Promise<{ id: string }>;
}) {
  const session = await getServerSession(authOptions);

  if (!session?.user || session.user.role !== Role.ADMIN) {
    redirect("/admin-login");
  }

  const { id } = await params;
  const query=await searchParams;
  const {scope="tour"}=query;
  if(typeof scope!=="string" || scope.length>160)notFound();

  const tour = await db.tour.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      destinations: true,
      itinerary: true,
      overviewItinerary: true,
      hotelProcurementSchedule: true,
      departureDates:{select:{id:true,date:true}},
      bookings:{where:{status:{notIn:["CANCELLED","WAITLIST"]}},
        select:{id:true,departureDateId:true,departureDateSnapshot:true,travelStartDateSnapshot:true}},
    },
  });

  if (!tour || !resolveScope(scope,tour.departureDates,tour.bookings)) notFound();
  const schedule=readHotelProcurementSchedule(tour.hotelProcurementSchedule);
  const initialStay=stayIndex(query,schedule?.revision,schedule?.stays??[]);

  const hotels = await db.supplier.findMany({
    where: { type: "HOTEL" },
    select: {
      id: true,
      name: true,
      city: true,
      country: true,
      email: true,
      phone: true,
      website: true,
      address: true,
      postalCode: true,
      preferred: true,
      status: true,
      notes: true,
      contacts: {
        select: { email: true, phone: true, isPrimary: true, notes: true },
        orderBy: { isPrimary: "desc" },
      },
    },
    orderBy: [{ preferred: "desc" }, { name: "asc" }],
    take: 500,
  });

  return (
    <main className="mx-auto max-w-7xl space-y-5 p-6">
      <div className="flex flex-wrap gap-4 text-sm font-medium text-blue-800">
        <Link href={`/admin/operations/${encodeURIComponent(tour.id)}?scope=${encodeURIComponent(scope)}&view=hotels`} className="underline">Tour Operations</Link>
        <Link href="/admin/epoch-ai" className="underline">
          Back to Epoch AI
        </Link>
        <Link
          href="/admin/epoch-ai/hotel-procurement"
          className="underline"
        >
          Select another tour
        </Link>
        <Link
          href={`/admin/tours/${encodeURIComponent(tour.id)}`}
          className="underline"
        >
          View tour record
        </Link>
        <Link href={`/admin/tours/${encodeURIComponent(tour.id)}/hotel-inquiry-history`} className="underline">
          Hotel Inquiry History
        </Link>
        <Link
          href={`/admin/quotes/new?tourId=${encodeURIComponent(tour.id)}`}
          className="underline"
        >
          Prepare quotation for this tour
        </Link>
      </div>

      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-[#8B0000]">
          Epoch AI | Supplier Procurement
        </p>
        <h1 className="mt-2 text-3xl font-bold text-[#001F3F]">
          Hotel Procurement
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          {tour.title} · Shared hotel schedule across departures
        </p>
      </div>

      <HotelProcurementPilot
        key={tour.id+"-"+scope+"-"+initialStay+"-"+(query.revision??"")}
        initialStay={initialStay} scope={scope}
        tourId={tour.id}
        destinations={tour.destinations}
        itinerary={tour.itinerary?.trim() || tour.overviewItinerary}
        savedSchedule={schedule}
        hotels={hotels.map(({status, notes, ...hotel}) => ({
          ...hotel,
          researchFacts: notes?.split(/\r?\n/).filter(line => line.startsWith("Public research note: ")) ?? [],
          contactPending: status === "INACTIVE" && Boolean(notes?.split(/\r?\n/).includes(PENDING_HOTEL_CONTACT_NOTE)),
        }))}
      />
    </main>
  );
}
