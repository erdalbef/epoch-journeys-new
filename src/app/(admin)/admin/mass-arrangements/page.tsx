import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import Link from "next/link";
import { Church, Plus } from "lucide-react";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/authOptions";
import { redirect } from "next/navigation";
import { churchProfile } from "@/lib/epoch-ai/churchReview";
import { db } from "@/lib/db";

function date(value: Date | null) {
  return value ? new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(value) : "Date pending";
}

export default async function MassArrangementsPage({searchParams}:{searchParams:Promise<{q?:string}>}) {
  const session=await getServerSession(authOptions);
  if(session?.user?.role!=="ADMIN")redirect("/admin-login");
  const params=await searchParams;
  const q=typeof params.q==="string"?params.q.trim().slice(0,100):"";
  const churches=await db.supplier.findMany({
    where:{type:"CHURCH_SHRINE",...(q?{OR:[
      {name:{contains:q,mode:"insensitive" as const}},{city:{contains:q,mode:"insensitive" as const}},
      {country:{contains:q,mode:"insensitive" as const}}
    ]}:{})},
    orderBy:[{country:"asc"},{city:"asc"},{name:"asc"}],take:101,
    select:{id:true,name:true,city:true,country:true,status:true,notes:true,_count:{select:{massArrangements:true}}}
  });
  const arrangements = await db.massArrangement.findMany({
    orderBy: [{ massDate: "asc" }, { createdAt: "desc" }],
    include: {
      supplier: { select: { id: true, name: true } },
      tour: { select: { id: true, title: true } },
      booking: { select: { id: true, bookingReference: true } },
    },
  });

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 p-4 sm:p-6 lg:p-8">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#8B0000]">Pilgrimage operations</p>
          <h1 className="mt-1 text-3xl font-bold text-slate-950">Mass Arrangements</h1>
          <p className="mt-2 text-sm text-slate-500">Track requested and confirmed Masses, sacristy contacts, celebrants, donations and access notes.</p>
        </div>
        <Link href="/admin/mass-arrangements/new" className={actionButtonClass("review")}>
          <Plus className="h-4 w-4"/> New Arrangement
        </Link>
      </div>

      <section id="churches" className="space-y-3 rounded-xl border bg-white p-4">
        <h2 className="text-lg font-bold text-slate-950">Church CRM · churches, shrines and chapels</h2>
        <p className="text-sm">Check identity and affiliation first. A pastoral visit or previous arrangement does not guarantee Mass for a new group.</p>
        <form method="get" className="flex flex-wrap items-end gap-2">
          <label>Church, city or country<input className="block rounded border p-2" name="q" maxLength={100} defaultValue={q}/></label>
          <button className={actionButtonClass("review")}>Search churches</button>
          <Link className={actionButtonClass("secondary")} href="/admin/suppliers/new?type=CHURCH_SHRINE">Add church or shrine</Link>
        </form>
        {!churches.length&&<p>No matching records. Check local spellings and existing suppliers before adding a church.</p>}
        {churches.length>100&&<p>First 100 results. Narrow your search.</p>}
        <div className="max-h-96 divide-y overflow-auto">
          {churches.slice(0,100).map(c=>{
            const p=churchProfile(c.notes).profile;
            return <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div><Link className="font-semibold text-blue-900 underline" href={`/admin/suppliers/${c.id}`}>{c.name} · {c.city} {c.country}</Link>
                <p>{c.status} · {p.affiliation} · {c._count.massArrangements} linked arrangements</p>
                {p.date&&<p className="break-all">Source recorded {p.date} · {p.source}</p>}
              </div>
              <Link className={actionButtonClass("secondary")} href={`/admin/suppliers/${c.id}/edit`}>Review profile</Link>
              {c.status==="ACTIVE"&&p.affiliation==="Catholic"&&<Link className={actionButtonClass("review")} href={`/admin/mass-arrangements/new?supplierId=${c.id}`}>Prepare Mass</Link>}
            </div>;
          })}
        </div>
      </section>
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="divide-y divide-slate-100">
          {arrangements.map((item) => (
            <div key={item.id} className="grid gap-4 px-5 py-4 lg:grid-cols-[1.2fr_.8fr_.7fr_auto] lg:items-center">
              <div className="flex gap-3">
                <span className="rounded-xl bg-slate-100 p-2 text-[#001F3F]"><Church className="h-5 w-5"/></span>
                <div>
                  <p className="font-semibold text-slate-900">{item.churchName}</p>
                  <p className="text-sm text-slate-500">{[item.city, item.country].filter(Boolean).join(", ") || item.supplier?.name || "Location pending"}</p>
                </div>
              </div>
              <div><p className="font-medium text-slate-800">{date(item.massDate)}{item.massTime ? ` · ${item.massTime}` : ""}</p><p className="text-xs text-slate-500">{item.language || "Language pending"}</p></div>
              <div><p className="text-sm text-slate-700">{item.tour?.title || item.booking?.bookingReference || "Not yet linked"}</p><p className="text-xs text-slate-500">{item.celebrantName || "Celebrant pending"}</p></div>
              <div><span className="text-sm font-semibold">{item.status}</span>
                <details className="text-xs"><summary className="cursor-pointer text-blue-900">Evidence</summary>
                  <p className="break-words whitespace-pre-line">{item.liturgicalNotes||"Check Catholic affiliation and permission."}</p>
                  <p>{item.confirmationReference||"No confirmation reference on file."}</p>
                </details>
              </div>
            </div>
          ))}
          {arrangements.length === 0 && <div className="px-5 py-16 text-center text-sm text-slate-500">No Mass arrangements have been created yet.</div>}
        </div>
      </div>
    </div>
  );
}
