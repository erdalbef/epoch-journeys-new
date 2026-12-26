import Link from "next/link";
import { db } from "@/lib/db";
import { requireOperator } from "@/lib/operations/read";
import { iso, formatDay } from "@/lib/operations/plan";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";

export const dynamic="force-dynamic";

export default async function OperationsIndex({searchParams}:{searchParams:Promise<{q?:string;page?:string}>}){
  await requireOperator();
  const params=await searchParams;
  const q=typeof params.q==="string"?params.q.trim().slice(0,100):"";
  const page=typeof params.page==="string"&&/^[1-9]\d{0,3}$/.test(params.page)?Number(params.page):1;
  const search={contains:q,mode:"insensitive" as const};
  const today=new Date(new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"}));
  const tours=await db.tour.findMany({
    where:q?{OR:[{title:search},{tourCode:search},{destinations:{has:q}},
      {bookings:{some:{bookingReference:search,status:{notIn:["CANCELLED","WAITLIST"]}}}}]}:{},
    orderBy:[{updatedAt:"desc"},{id:"asc"}],skip:(page-1)*15,take:16,
    select:{id:true,title:true,tourCode:true,duration:true,isPublished:true,
      departureDates:{where:{date:{gte:today}},orderBy:[{date:"asc"},{id:"asc"}],take:1,select:{id:true,date:true}},
      _count:{select:{departureDates:true,bookings:{where:{departureDateId:null,status:{notIn:["CANCELLED","WAITLIST"]}}}}}}
  });
  const url=(p:number)=>"/admin/operations?q="+encodeURIComponent(q)+"&page="+p;
  return <main className="mx-auto max-w-6xl space-y-6 p-4 text-slate-900 sm:p-7">
    <div><p className="text-xs font-bold uppercase tracking-widest text-blue-800">Operations · Admin</p>
      <h1 className="mt-2 text-3xl font-bold text-[#001F3F]">Tour Operations</h1>
      <p className="mt-2 text-sm text-slate-600">Open a tour plan or go straight to its next scheduled departure.</p></div>
    <form className="flex flex-wrap gap-2" method="get">
      <input className="min-w-0 flex-1 rounded-lg border border-slate-400 bg-white px-3 py-2" type="search" aria-label="Find tour" placeholder="Tour name, code or booking reference" name="q" maxLength={100} defaultValue={q}/>
      <button className={actionButtonClass("review")}>Search</button>
      {q&&<Link className={actionButtonClass("secondary")} href="/admin/operations">Clear</Link>}
    </form>
    <section className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
      <h2 className="px-5 py-3 text-sm font-semibold text-slate-600">{q?"Matching tours":"All tours · Recently updated first"}</h2>
      {!tours.length&&<p className="p-6">No tours found on this page.</p>}
      {tours.slice(0,15).map(t=>{
        const href="/admin/operations/"+encodeURIComponent(t.id),d=t.departureDates[0];
        return <article key={t.id} className="flex flex-wrap items-center justify-between gap-3 p-5">
          <div className="min-w-0"><h3 className="break-words font-semibold"><Link href={href} className="text-blue-900 hover:underline">{t.title}</Link></h3>
          <p className="mt-1 text-sm text-slate-600">{[t.tourCode,!t.isPublished&&"Unpublished",t.duration+" days",t._count.departureDates+" scheduled dates",t._count.bookings+" separate bookings"].filter(Boolean).join(" · ")}</p></div>
          <div className="flex flex-wrap gap-2">{d&&<Link className={actionButtonClass("secondary")} href={href+"?scope=d-"+encodeURIComponent(d.id)}>{formatDay(iso(d.date))}</Link>}
            <Link className={actionButtonClass("review")} href={href}>Open tour</Link></div>
        </article>;
      })}
    </section>
    <nav className="flex items-center gap-3 text-sm">{page>1&&<Link className={actionButtonClass("secondary")} href={url(page-1)}>Previous</Link>}
      Page {page}{tours.length>15&&<Link className={actionButtonClass("secondary")} href={url(page+1)}>Next</Link>}</nav>
  </main>;
}
