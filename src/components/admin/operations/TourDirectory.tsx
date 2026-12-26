import Link from "next/link";
import { db } from "@/lib/db";
import { requireOperator } from "@/lib/operations/read";
import { iso, formatDay } from "@/lib/operations/plan";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";

import { Banner } from "./OperationsArt";
import { MapPinned, Church, Files } from "lucide-react";

export type DirectoryProps={searchParams:Promise<{q?:string;page?:string;view?:string}>};
export default async function TourDirectory({searchParams,section}:{section:"operations"|"church"|"documents"} & DirectoryProps){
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
  const church=section==="church",docs=section==="documents";
  const root=church?"/admin/epoch-ai/church-planning":"/admin/operations";
  const folder=docs?root+"?view=documents":root;
  const title=church?"Churches & Mass":docs?"Tour documents":"Tour Operations";
  const Icon=church?Church:docs?Files:MapPinned;
  const url=(p:number)=>folder+(docs?"&":"?")+"q="+encodeURIComponent(q)+"&page="+p;
  return <main className="mx-auto max-w-6xl space-y-6 p-4 text-slate-900 sm:p-7">
    <Banner>
      <p className="text-xs font-bold uppercase tracking-[.18em] text-amber-200">Epoch Journeys · {church?"Epoch AI":"Operations"}</p>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
      <p className="text-sm">{church?"Choose a tour to plan private Mass with the group’s priest.":docs?"Choose a tour to review the document checklist.":"Review a shared itinerary or open the next scheduled departure."}</p>
    </Banner>
    <form className="flex flex-wrap gap-2" method="get" action={root}>
      {docs&&<input type="hidden" name="view" value="documents"/>}
      <input className="min-w-0 flex-1 rounded-lg border border-slate-400 bg-white px-3 py-2" type="search" aria-label="Find tour" placeholder="Tour name, code or booking reference" name="q" maxLength={100} defaultValue={q}/>
      <button className={actionButtonClass("review")}>Search</button>
      {q&&<Link className={actionButtonClass("secondary")} href={folder}>Clear</Link>}
    </form>
    <section className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
      <h2 className="px-5 py-3 text-sm font-semibold text-slate-600">{q?"Matching tours":"All tours · Recently updated first"}</h2>
      {!tours.length&&<p className="p-6">No tours found on this page.</p>}
      {tours.slice(0,15).map(t=>{
        const href=root+"/"+encodeURIComponent(t.id)+(docs?"?view=documents":""),d=t.departureDates[0];
        return <article key={t.id} className="flex flex-wrap items-center gap-3 p-5 hover:bg-sky-50/40">
          <span className="rounded-xl bg-blue-50 p-3 text-blue-700"><Icon size={21} aria-hidden/></span>
          <div className="min-w-0 flex-1 basis-60"><h3 className="break-words font-semibold"><Link href={href} className="text-blue-900 hover:underline">{t.title}</Link></h3>
          <p className="mt-1 text-sm text-slate-600">{[t.tourCode,!t.isPublished&&"Unpublished",t.duration+" days",t._count.departureDates+" scheduled dates",t._count.bookings+" separate bookings"].filter(Boolean).join(" · ")}</p></div>
          <div className="flex flex-wrap gap-2">{d&&<Link className={actionButtonClass("secondary")} href={href+(docs?"&":"?")+"scope=d-"+encodeURIComponent(d.id)}>{formatDay(iso(d.date))}</Link>}
            <Link className={actionButtonClass("review")} href={href}>{church?"Plan Mass":docs?"View documents":"Open tour"}</Link></div>
        </article>;
      })}
    </section>
    <nav className="flex items-center gap-3 text-sm">{page>1&&<Link className={actionButtonClass("secondary")} href={url(page-1)}>Previous</Link>}
      Page {page}{tours.length>15&&<Link className={actionButtonClass("secondary")} href={url(page+1)}>Next</Link>}</nav>
  </main>;
}
