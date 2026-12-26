import Link from "next/link";
import { ArrowLeft, ChevronRight, CalendarDays, ClipboardCheck, Users, Files, BedDouble, Church, Bus, Utensils,
  Ticket, MapPinned, TrainFront, Plane, Phone, Wallet, Headphones, UserRound, Ship } from "lucide-react";
import type { ReactNode } from "react";
import type { Dashboard } from "@/lib/operations/read";
import { documents, formatDay, modules, rosterStatus } from "@/lib/operations/plan";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { Banner } from "./OperationsArt";
import { LayoutGrid, Route, ListChecks, Sparkles, BellRing } from "lucide-react";
const tabIcons=[LayoutGrid,Route,ListChecks,Users,Files,Wallet];
const tones=["bg-blue-100 text-blue-800","bg-emerald-100 text-emerald-800","bg-violet-100 text-violet-800","bg-orange-100 text-orange-900","bg-rose-100 text-rose-800","bg-cyan-100 text-cyan-800"];

const icon={hotels:BedDouble,mass:Church,transport:Bus,meals:Utensils,visits:Ticket,guides:MapPinned,
  trains:TrainFront,flights:Plane,documents:Files,emergency:Phone,finance:Wallet};
const tabs=[["overview","Overview"],["daily","Day by day"],["services","Services"],["people","Pilgrims"],
  ["documents","Documents"],["finance","Finance"]];
const panels=[["manager","Tour Manager"],["audio","Audio sets"],["water","Ferries & cruises"],["check","Readiness review"]];
const card="min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm";
const link="font-semibold text-blue-800 underline underline-offset-4 hover:text-blue-950";
const bookingPath=(id:string)=>"/admin/bookings/"+encodeURIComponent(id);
function Panel({title,children}:{title:string;children:ReactNode}){
  return <section className={card+" space-y-4 p-5"}><h2 className="text-lg font-bold text-[#001F3F]">{title}</h2>{children}</section>;
}
function Flag({children,attention=false}:{children:ReactNode;attention?:boolean}){
  return <span className={"inline-flex rounded-md px-2 py-1 text-xs font-semibold "+(attention?"bg-amber-100 text-amber-950":"bg-slate-100 text-slate-700")}>{children}</span>;
}
function ModuleLink({href,title,summary,children}:{href:string;title:string;summary:string;children:ReactNode}){
  return <Link href={href} prefetch={false} className={card+" flex items-center gap-3 p-4 hover:border-blue-600 focus-visible:outline-2 focus-visible:outline-blue-800"}>
    <span className="rounded-xl bg-blue-50 p-2.5 text-blue-800">{children}</span>
    <span className="min-w-0 flex-1"><strong className="block text-slate-950">{title}</strong><span className="mt-1 block text-sm text-slate-600">{summary}</span></span>
    <ChevronRight size={17} className="text-blue-800" aria-hidden/>
  </Link>;
}
export default function TourDashboard({data:d,view}: {data:Dashboard;view:string}){
  const id=encodeURIComponent(d.id),base="/admin/operations/"+id,master=d.scope.key==="tour";
  const url=(v:string)=>base+"?scope="+encodeURIComponent(d.scope.key)+"&view="+v;
  const suffix=id+"?scope="+encodeURIComponent(d.scope.key);
  const hotel="/admin/epoch-ai/hotel-procurement/"+suffix;
  const church="/admin/epoch-ai/church-planning/"+suffix;
  const atStay=(i:number)=>"&stay="+i+"&revision="+d.revision;
  const nordic=/stockholm|scandinavia|sweden|sverige/i.test([d.title,...d.destinations].join(" "));
  const confirmedMass=d.masses.filter(m=>m.status==="CONFIRMED").length;
  const mod=modules.find(([key])=>key===view);
  const panel=panels.find(([key])=>key===view);
  const tab=tabs.find(([key])=>key===view);
  const current=tab?.[0]??(view==="check"?"overview":mod||panel?"services":"overview");
  const groups=d.bookings;
  const entries=groups.flatMap(g=>g.rows.map(row=>({...row,reference:g.reference,id:g.id})));
  const pending=entries.filter(e=>!e.confirmed);
  const pax=groups.reduce((n,b)=>n+b.pax,0);
  const overdue=d.deadlines.filter(r=>r.date<d.today);
  const options=[{key:"tour",label:"Tour plan · Shared across dates"},
    ...d.departures.map(t=>({key:"d-"+t.id,label:formatDay(t.date)+" · "+t.status.replaceAll("_"," ")})),
    ...d.privateGroups.map(b=>({key:"b-"+b.id,label:b.reference+" · "+formatDay(b.date)}))];
  const labels=new Map<string,number>();
  for(const o of options)labels.set(o.label,(labels.get(o.label)??0)+1);
  for(const o of options)if((labels.get(o.label)??0)>1)o.label+=" · "+o.key.slice(-6);
  const selected=options.find(o=>o.key===d.scope.key);
  const mapDays=d.plan.rows;
  const gaps=groups.filter(g=>g.records!==g.pax||!g.pax||g.rooms||g.passports||g.emergency);
  const missingManager=groups.filter(g=>!g.manager);
  const emptySections=modules.filter(([key])=>!entries.some(e=>e.code===key)).map(([,label])=>label);
  const review=[
    ...(!d.plan.valid?[["daily","Check the itinerary day headings against the tour duration."]]:[]),
    ...(mapDays.some(day=>day.mismatch)||groups.some(g=>g.start&&g.start!==d.scope.start||g.end&&d.plan.valid&&mapDays.at(-1)?.date!==g.end)?
      [["daily","The saved dates differ. Recheck the daily programme."]]:[]),
    ...(d.badSchedule?[["hotels","The saved hotel schedule needs review."]]:[]),
    ...(!master&&!groups.length?[["overview","No eligible bookings are linked to this departure."]]:[]),
    ...(groups.length&&!entries.length?[["services","No service checklist entries yet. Review the required services."]]:[]),
    ...(groups.some(g=>g.status!=="CONFIRMED")?[["overview","Check pending group bookings before committing services."]]:[]),
    ...(gaps.length?[["people","Review the pilgrim records for "+gaps.length+" booking(s)."]]:[]),
    ...(missingManager.length?[["manager","A Tour Manager is missing on "+missingManager.length+" booking(s)."]]:[]),
    ...(d.massIncluded&&d.masses.every(m=>m.status!=="CONFIRMED")?[["mass","Review Mass arrangements. No confirmed parish record in this selection."]]:[]),
    ...modules.flatMap(([key,label])=>{
      const n=pending.filter(r=>r.code===key).length;
      return n?[[key,label+" · "+n+" open checklist item(s)"]]:[];
    })
  ];
  const deadlines=(limit:number)=><div className="divide-y divide-slate-100">
    {d.deadlines.length===0&&<p className="text-slate-600">No open deadlines recorded here.</p>}
    {d.deadlines.slice(0,limit).map((e,i)=><Link prefetch={false} className="flex flex-wrap items-center justify-between gap-2 py-3 text-blue-900 hover:underline" key={i} href={e.href}>
      {e.label}<Flag attention={e.date<=d.today}>{e.date<d.today?"Overdue · ":e.date===d.today?"Today · ":""}{formatDay(e.date)}</Flag></Link>)}</div>;
  const checks=(limit:number)=><div className="divide-y divide-slate-100">
    {review.slice(0,limit).map(([key,text],i)=><Link key={i} prefetch={false} className="flex items-center justify-between gap-2 py-3 font-medium text-blue-900 hover:underline" href={url(key)}>
      {text}<ChevronRight size={16} aria-hidden/></Link>)}
    {!review.length&&<p>No flags in the records checked. Review the coverage of each service.</p>}</div>;
  const controls=(anchor:string)=>groups.length?<div className="flex flex-wrap gap-3">
    {groups.map(g=><Link key={g.id} className={actionButtonClass("secondary")} prefetch={false}
      href={bookingPath(g.id)+"/control#"+anchor}>Open {g.reference} · Booking control</Link>)}</div>:
    <p className="text-slate-600">{master?"Choose a dated departure or separate booking to review group records.":"No group booking is linked here."}</p>;
  const serviceGrid=<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
    {modules.filter(([key])=>!["documents","finance"].includes(key)).map(([key,label])=>{
      const list=entries.filter(e=>e.code===key),Icon=icon[key];
      const summary=list.length?list.filter(e=>e.confirmed).length+" of "+list.length+" checklist items confirmed":
        key==="hotels"?d.inquiries+" inquiries across the tour":key==="mass"?d.masses.length+" arrangements in view":"No checklist entries";
      return <ModuleLink key={key} href={url(key)} title={label} summary={summary}><Icon size={20}/></ModuleLink>;
    })}
    <ModuleLink title="Tour Manager" href={url("manager")} summary={groups.filter(g=>g.manager).length+" bookings with a name"}><UserRound size={20}/></ModuleLink>
    <ModuleLink title="Audio sets" href={url("audio")} summary={groups.filter(g=>g.audio).length+" providers recorded"}><Headphones size={20}/></ModuleLink>
    <ModuleLink title="Ferries & cruises" href={url("water")} summary="Crossings in the itinerary"><Ship size={20}/></ModuleLink>
  </div>;
  const summaryRows=[...modules.slice(0,5),["manager","Tour Manager",""] as const];
  const summary=<div className="divide-y divide-slate-100">
    {summaryRows.map(([key,label],i)=>{
      const Icon=key==="manager"?UserRound:icon[key];
      const list=entries.filter(e=>e.code===key);
      const confirmed=list.filter(e=>e.confirmed).length;
      const info=key==="hotels"&&master?d.inquiries+" inquiries · "+(d.offerRecords??0)+" offer records":
        key==="mass"?confirmedMass+" of "+d.masses.length+" Mass records confirmed":
        key==="manager"&&groups.length?(groups.length-missingManager.length)+" of "+groups.length+" bookings have a name":
        list.length?confirmed+" of "+list.length+" checklist items confirmed":
        master?"Select a departure for booking details":"No checklist entries";
      const status=key==="mass"?(d.masses.length?(confirmedMass===d.masses.length?"Confirmed":"Review"):d.massIncluded?"Review":"No records"):
        key==="hotels"&&master?(d.inquiries||d.offerRecords?"Review":"No records"):
        key==="manager"?(missingManager.length?"Review":groups.length?"Recorded":"No records"):
        list.length?(confirmed===list.length?"Confirmed":"Review"):"No records";
      return <Link key={key} prefetch={false} className="flex flex-wrap items-center gap-3 py-3 hover:bg-blue-50/50" href={url(key)}>
        <span className={"rounded-xl p-2.5 "+tones[i]}><Icon size={19} aria-hidden/></span>
        <span className="min-w-0 flex-1 basis-36"><strong className="block text-slate-950">{label}</strong>
          <span className="text-xs text-slate-600">{info}</span></span>
        <span className={"rounded-full px-2.5 py-1 text-xs font-semibold "+(status==="Confirmed"?tones[1]:status==="Review"?tones[3]:status==="Recorded"?tones[0]:"bg-slate-100 text-slate-600")}>{status}</span>
        <ChevronRight size={16} aria-hidden className="text-slate-500"/>
      </Link>;
    })}
  </div>;
  const checklist=mod?<Panel title={mod[1]+" · Booking checklist"}>
    <p>These are operator entries. Check the supporting confirmation before relying on a booking.</p>
    {groups.map(g=>{
      const rows=g.rows.filter(e=>e.code===mod[0]);
      return <div key={g.id}><strong>{g.reference}</strong>
        {rows.length===0&&<p className="text-slate-600">No items recorded.</p>}
        {rows.map((e,i)=><div key={i} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2">
          <span>{[e.date,view==="emergency"?"Contact "+(i+1):e.name,view==="emergency"?"":e.location].filter(Boolean).join(" · ")}</span>
          <Flag attention={!e.confirmed}>{e.confirmed?"Marked confirmed":"Open"}</Flag></div>)}</div>;
    })}
    {controls(mod[2])}</Panel>:null;
  return <main className="mx-auto max-w-6xl space-y-5 break-words p-3 text-sm text-slate-800 sm:p-6">
    <header className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/admin/operations" className="inline-flex items-center gap-2 font-semibold text-blue-800"><ArrowLeft size={16}/>Tour Operations</Link>
        <span className="text-xs font-semibold text-slate-600">Admin · Read-only overview</span>
      </div>
      <Banner nordic={nordic}>
        <p className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-[.14em] text-amber-200">
          {d.code} <span className="rounded-full border border-white/25 bg-white/10 px-3 py-1 text-white">{master?"Shared plan":d.scope.booking?"Separate booking":"Departure"}</span>
        </p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{d.title}</h1>
        <p className="flex flex-wrap items-center gap-2 font-medium"><CalendarDays size={17} aria-hidden/>{d.duration} days
          {!master&&" · "+selected?.label}{pax>0&&" · "+pax+" pilgrims"}</p>
        <p>{d.destinations.join("  ·  ")}</p>
      </Banner>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-md text-slate-600">{master?(options.length>1?"Select a departure for group records and deadlines.":"No scheduled dates or eligible bookings yet."):"Group results refer to this selection. The hotel schedule is shared."}</p>
        <form method="get" action={base} className="w-full min-w-0 max-w-full space-y-1 sm:w-96">
          <label className="font-semibold" htmlFor="op-scope">Tour plan or departure</label>
          <div className="flex min-w-0 max-w-full gap-2">
            <select className="min-w-0 max-w-full flex-1 rounded-lg border border-slate-400 bg-white p-2" id="op-scope" name="scope" key={d.scope.key} defaultValue={d.scope.key}>
              {options.map(o=><option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
            <input type="hidden" name="view" value={view}/>
            <button className={actionButtonClass("review")}>View</button>
          </div>
        </form>
      </div>
      <nav aria-label="Tour sections" className="flex flex-wrap gap-1 border-b border-slate-200">
        {tabs.map(([key,label],i)=>{const Icon=tabIcons[i];return <Link href={url(key)} prefetch={false} key={key} aria-current={current===key?"page":undefined}
          className={"inline-flex items-center gap-2 border-b-[3px] px-3 py-3 font-semibold "+(current===key?"border-blue-700 text-blue-800":"border-transparent text-slate-600 hover:bg-blue-50")}><Icon aria-hidden size={17}/>{label}</Link>;})}
      </nav>
    </header>
    {current==="overview"&&view!=="check"&&<>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(master?[["Hotel inquiries",d.inquiries,BedDouble,"hotels"],["Offer records",d.offerRecords??0,Files,"hotels"],
          ["Mass records",d.masses.length,Church,"mass"],["Linked finance files",d.files,Wallet,"finance"]] as const:
          [["Pilgrims on file",pax,Users,"people"],["Open items",pending.length,ClipboardCheck,"services"],
          ["Overdue",overdue.length,CalendarDays,"check"],["Linked finance files",d.files,Files,"finance"]] as const).map(([label,value,Icon,key],i)=>
          <Link key={label} prefetch={false} className={card+" flex flex-wrap items-center gap-3 p-4 hover:border-blue-500"} href={url(key)}>
            <span className={"rounded-xl p-3 "+tones[i]}><Icon size={22} aria-hidden/></span>
            <span className="text-slate-600">{label}<strong className="block text-3xl tracking-tight text-blue-950">{value}</strong></span>
          </Link>)}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Panel title="Service overview">{summary}
          <Link href={url("services")} className={link}>All services</Link>
        </Panel>
        <div className="space-y-4">
          <section className={card+" space-y-3 p-5"}>
            <h2 className="flex items-center gap-2 text-lg font-bold text-blue-950"><BellRing className="text-amber-700" size={18} aria-hidden/>Needs attention
              <span className="rounded-full bg-amber-100 px-2.5 text-sm text-amber-950">{review.length}</span></h2>
            {checks(3)}<Link className={actionButtonClass("review")} href={url("check")}>Check tour readiness</Link>
          </section>
          {((d.massIncluded&&!confirmedMass)||d.badSchedule||master&&d.inquiries>0)&&<aside className="space-y-2 rounded-2xl border border-violet-200 bg-violet-50 p-5 text-violet-950">
            <h2 className="flex items-center gap-2 font-bold"><Sparkles size={17} aria-hidden/>Next step in Epoch AI</h2>
            {d.badSchedule?<Link prefetch={false} className={link} href={hotel}>Review the shared hotel schedule</Link>:
              d.massIncluded&&!confirmedMass?<><p>No confirmed parish record here. Check private Mass availability for the group’s priest.</p>
                <Link prefetch={false} className={link} href={church}>Review churches in Epoch AI</Link></>:
                <Link prefetch={false} className={link} href={hotel}>Review hotel inquiries and terms</Link>}
          </aside>}
          <Panel title="Deadlines">{deadlines(3)}
            {d.deadlines.length>3&&<Link className={link} href={url("check")}>All deadlines</Link>}
            <p className="text-xs text-slate-600">Booking payments, rooming reviews and approved supplier balances.</p>
          </Panel>
        </div>
      </div>
      {master?<Panel title="Departures & separate bookings">
        <div className="flex max-h-48 flex-wrap gap-2 overflow-y-auto">{options.slice(1).map(o=><Link prefetch={false} key={o.key} className={actionButtonClass("secondary")} href={base+"?scope="+encodeURIComponent(o.key)}>{o.label}</Link>)}</div>
        <div className="flex flex-wrap gap-4"><Link className={link} href={"/admin/tours/"+id}>Tour record</Link>
          <Link className={link} href={"/admin/tours/"+id+"/departures"}>Manage departure dates</Link></div>
      </Panel>:<Panel title={"Group details · "+selected?.label}>
        {!groups.length&&<p>No eligible bookings. Cancelled and waitlisted records are excluded.</p>}
        {groups.map(g=><div className="flex flex-wrap items-center justify-between gap-2" key={g.id}>
          <Link className={link} href={bookingPath(g.id)}>{[g.reference,g.group,g.agency].filter(Boolean).join(" · ")}</Link>
          <span>{g.pax} pilgrims · {g.status.replaceAll("_"," ")}</span></div>)}
      </Panel>}
    </>}
    {view==="check"&&<>
      <Panel title="Readiness review"><p>Checks saved records only. A clear list cannot establish that all required services are booked.</p>
        {checks(Infinity)}
        {groups.length>0&&emptySections.length>0&&<p className="text-slate-700">Review sections with no entries · {emptySections.join(" · ")}</p>}
        {master&&<p>For an operational review select a dated departure or separate booking.</p>}
        <Link className={link} href={url("services")}>Review service coverage</Link>
      </Panel>
      <Panel title={"Open deadlines · "+formatDay(d.today)}>{deadlines(Infinity)}</Panel>
    </>}
    {view==="daily"&&<Panel title="Day by day">
      <p>Service labels highlight words in the programme. Check inclusions, dates and reservations separately.</p>
      {!d.plan.valid&&<p className="rounded-lg bg-amber-50 p-3 text-amber-950">The day headings do not match the duration. Check the original itinerary before assigning dates.</p>}
      {mapDays.map((day,i)=><details key={i} className="rounded-xl border border-slate-200 p-4">
        <summary className="cursor-pointer font-bold text-blue-950">{day.heading} {day.date&&" · "+formatDay(day.date)}
          {day.mismatch&&<Flag attention>Check dates</Flag>}
          <span className="mt-2 flex flex-wrap gap-1">{day.tags.map(tag=><Flag key={tag}>{tag}</Flag>)}</span>
        </summary>
        <p className="mt-3 whitespace-pre-line leading-6">{day.block}</p>
        {day.calendar?.calendar.length?<p className="mt-3 font-semibold text-amber-900">{day.calendar.calendar.join(" · ")} {day.calendar.blocked?"Plan the liturgy separately.":""}</p>:null}
        {day.date&&d.masses.filter(m=>m.massDate===day.date).map((m,j)=><p key={j} className="mt-2">Mass · {m.churchName} · {m.massTime||"Time pending"} · {m.status}</p>)}
        {day.date&&entries.filter(e=>e.date===day.date&&!["emergency","documents","finance"].includes(e.code)).map((e,j)=><p key={j}>{e.reference} · {e.label} · {e.name} · {e.confirmed?"Marked confirmed":"Open"}</p>)}
      </details>)}
      <details><summary className="cursor-pointer font-semibold text-blue-800">Original programme</summary><p className="whitespace-pre-line">{d.source||"No text saved."}</p></details>
      <Link href={"/admin/tours/"+id} className={link}>Review itinerary standards</Link>
    </Panel>}
    {view==="services"&&serviceGrid}
    {current==="services"&&view!=="services"&&<Link className={link} href={url("services")}>All services</Link>}
    {(view==="hotels"||view==="water")&&<Panel title={view==="hotels"?"Hotels · Shared tour plan":"Ferries & cruises · Shared tour plan"}>
      {d.stays.map((s,i)=>(view==="water"?!s.ferry:s.ferry)?null:<p key={i}>{s.ferry?.label||s.city} · {formatDay(s.checkIn)} – {formatDay(s.checkOut)}{!s.ferry&&" · "+s.rooms+" rooms"} {!s.ferry&&<Link prefetch={false} className={link} href={hotel+atStay(i)}>Review in Epoch AI</Link>}</p>)}
      {view==="hotels"&&master&&<p>{d.offerRecords} linked offer records, excluding rejected and superseded versions. These can include unverified terms.</p>}
      <p>Review shared dates before using this plan for a group. An inquiry does not confirm availability.</p>
      {view==="hotels"?<div className="flex flex-wrap gap-2">
        <Link className={actionButtonClass("review")} prefetch={false} href={hotel}>Hotel procurement in Epoch AI</Link>
        <Link className={actionButtonClass("secondary")} href={"/admin/tours/"+id+"/hotel-inquiry-history"}>{d.inquiries} tour inquiries</Link>
      </div>:<><Link className={link} href={url("daily")}>Check daily crossings</Link>{controls("transportItems")}</>}
    </Panel>}
    {view==="mass"&&<>
      <Panel title="Churches & Mass">
        {d.masses.length===0&&<p>No Mass arrangements linked to this selection.</p>}
        {d.masses.map((m,i)=><p key={i}>{formatDay(m.massDate)} · {m.massTime||"Time pending"} · {m.churchName} · {m.status} {groups.find(g=>g.id===m.bookingId)?.reference}</p>)}
        <Link prefetch={false} className={actionButtonClass("review")} href={church}>Plan Mass in Epoch AI</Link>
        {d.stays.map((s,i)=>s.ferry?null:<p key={i}><Link prefetch={false} href={church+atStay(i)} className={link}>{s.city} · {formatDay(s.massDate||s.checkIn)} · Shared plan</Link></p>)}
      </Panel>
    </>}
    {(view==="manager"||view==="audio")&&<Panel title={panel?.[1]||"Team"}>
      {groups.map(g=><p key={g.id}>{g.reference} · {(view==="manager"?g.manager:g.audio)||"No name recorded"}</p>)}
      {controls(view==="manager"?"tourManagerInfo":"headsetInfo")}
      {view==="manager"&&<Link className={link} href={url("documents")}>Tour Manager operation sheet</Link>}
    </Panel>}
    {view==="people"&&<Panel title="Passport & rooming lists">
      <p>Only totals appear here. Check passport numbers, expiry dates through return and entry requirements separately. Draft room assignments count as incomplete.</p>
      {groups.map(g=><div key={g.id} className="rounded-xl border border-slate-200 p-4">
        <Link className={link} href={bookingPath(g.id)}>{g.reference}</Link> · {g.records} records for {g.pax} pilgrims
        {([["Passport fields"+(d.scope.start?" through departure":""),g.passports],["Confirmed room assignments",g.rooms],["Emergency details",g.emergency]] as const).map(([label,n])=>
          <div key={label} className="mt-3 flex flex-wrap justify-between gap-2">{label}<Flag attention={Boolean(n||g.records!==g.pax||!g.pax)}>{rosterStatus(g.pax,g.records,n)}</Flag></div>)}
      </div>)}
      {controls("emergencyItems")}
    </Panel>}
    {view==="documents"&&<>
      <Panel title="Tour document checklist">
        <p>Use this list to check the group folder. Record document status in Booking control. Check partner branding before sharing anything with pilgrims.</p>
        <ul className="grid gap-2 sm:grid-cols-2">{documents.map(name=><li key={name} className="rounded-lg bg-slate-50 px-3 py-2 font-medium">
          {name==="Tour brochure"&&d.brochure?<a className={link} target="_blank" rel="noopener noreferrer" href={d.brochure}>Tour brochure · Shared file</a>:
            name==="Tour Manager operation sheet"?<a href="#operation-sheet" className={link}>{name}</a>:
            ["Passport list","Rooming list"].includes(name)?<Link href={url("people")} className={link}>{name} · Review totals</Link>:name}</li>)}</ul>
      </Panel>
      <div id="operation-sheet"><Panel title="Tour Manager operation sheet · Internal preview">
        {groups.map(g=><div key={g.id}><strong>{g.reference} · {g.manager||"Manager pending"}</strong>
          {!g.days.length&&<p>No daily operations recorded.</p>}
          {g.days.map(([day,date,title,time,plan,mass,lunch,dinner,hotelName],i)=><details key={i} className="mt-2 rounded-lg border p-3">
            <summary className="cursor-pointer font-medium">{[day&&"Day "+day,date,title,time].filter(Boolean).join(" · ")||"Daily plan"}</summary>
            <p className="my-2 whitespace-pre-line">{plan}</p>
            <p>{[mass&&"Mass · "+mass,lunch&&"Lunch · "+lunch,dinner&&"Dinner · "+dinner,hotelName&&"Hotel · "+hotelName].filter(Boolean).join(" / ")}</p>
          </details>)}</div>)}
        {controls("dailyItinerary")}
      </Panel></div>
    </>}
    {view==="finance"&&<>
      <Panel title={"Finance · "+d.title}>
        <p>{selected?.label} · {master?"Only records linked directly to this shared plan appear here. Choose a departure or separate booking for group finances.":"Only records linked to this selection appear here."}</p>
        <h3 className="font-bold">Approved supplier balances</h3>
      {d.payables.length===0&&<p>No outstanding approved supplier balances linked to this selection.</p>}
      {d.payables.map(p=><div key={p.id} className="flex flex-wrap items-center justify-between gap-2">
        <Link className={link} href={"/admin/supplier-payables/"+encodeURIComponent(p.id)}>{p.title}</Link>
        <span>{p.currency} {p.balance} · {formatDay(p.dueDate)}</span></div>)}
      </Panel>
      <Panel title={"Linked finance documents · "+d.files}>
        {!d.files&&<p>No finance documents linked to this selection.</p>}
        {d.files>20&&<p>Showing the 20 most recently added documents.</p>}
        {d.financeTitles.map((f,i)=><p key={i} className="border-b border-slate-100 pb-2"><strong>{f.title}</strong> · {f.type.replaceAll("_"," ")} · {formatDay(f.documentDate)}</p>)}
      </Panel>
    </>}
    {checklist}
  </main>;
}
