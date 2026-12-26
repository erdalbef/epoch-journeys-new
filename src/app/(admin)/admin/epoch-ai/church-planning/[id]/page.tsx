import Link from "next/link";
import { notFound } from "next/navigation";
import { readDashboard, stayIndex, type Selection } from "@/lib/operations/read";
import { formatDay } from "@/lib/operations/plan";
import ChurchSearch from "@/components/admin/operations/ChurchSearch";
import { Banner } from "@/components/admin/operations/OperationsArt";

export const dynamic="force-dynamic";

export default async function ChurchPlanning({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<Selection>}){
  const {id}=await params;
  const query=await searchParams;
  const {scope="tour"}=query;
  if(typeof scope!=="string"||scope.length>160)notFound();
  const data=await readDashboard(id,scope,"mass");
  const idx=stayIndex(query,data.revision,data.stays);
  const stay=idx===undefined?undefined:data.stays[idx];
  const start=stay?.massDate||stay?.checkIn||data.scope.start||data.plan.rows[0]?.date||"";
  const suffix=encodeURIComponent(id)+"?scope="+encodeURIComponent(scope);
  const path="/admin/epoch-ai/church-planning/"+suffix;
  const link="font-semibold text-blue-800 underline underline-offset-4";
  return <main className="mx-auto max-w-6xl space-y-5 p-4 text-sm sm:p-7">
    <nav className="flex flex-wrap gap-5">
      <Link href="/admin/epoch-ai" className={link}>Epoch AI</Link>
      <Link href="/admin/epoch-ai/church-planning" className={link}>Select another tour</Link>
      <Link href={"/admin/operations/"+suffix+"&view=mass"} className={link}>Mass records for this tour</Link>
    </nav>
    <Banner><p className="text-xs font-bold uppercase tracking-widest text-amber-200">Epoch AI · {data.code}</p>
      <h1 className="text-3xl font-bold">Churches &amp; Mass</h1>
      <p>{data.title} · {scope==="tour"?"Shared tour plan":formatDay(data.scope.start)}</p>
    </Banner>
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-bold">Private Mass with our own priest</h2>
      {data.stays.some(s=>!s.ferry)&&<>
        <p>Shared hotel schedule · Check the date against the selected group before searching.</p>
        <div className="flex flex-wrap gap-2">
          {data.stays.map((s,i)=>s.ferry?null:<Link prefetch={false} key={i} aria-current={i===idx?"page":undefined}
            className={"rounded-lg px-3 py-2 font-semibold "+(i===idx?"bg-blue-700 text-white":"bg-blue-50 text-blue-900 hover:bg-blue-100")}
            href={path+"&stay="+i+"&revision="+data.revision}>{s.city} · {formatDay(s.checkIn)}</Link>)}
        </div>
      </>}
      <ChurchSearch key={suffix+"-"+idx+"-"+data.revision} tourId={id} start={start} initialCity={stay?.city} initialCountry={stay?.country}/>
      {stay&&<p className="border-t border-slate-200 pt-4">If a church is unavailable, <Link className={link}
        href={"/admin/epoch-ai/hotel-procurement/"+suffix+"&stay="+idx+"&revision="+data.revision}>review the hotel room option in {stay.city}</Link>. Confirm availability directly with the hotel.</p>}
    </section>
  </main>;
}
