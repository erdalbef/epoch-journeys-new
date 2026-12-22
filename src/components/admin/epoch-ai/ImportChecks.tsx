"use client";
import { useEffect, useRef, useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { planReview, type Item, type ReviewState } from "@/lib/epoch-ai/importReview";
import { hasDateWarning, peakMessage, specialDates, type JourneyCheck } from "@/lib/epoch-ai/journeyChecks";
import JourneyCheckPanel from "./JourneyCheckPanel";

const field="block w-full rounded-lg border border-slate-400 bg-white p-2 text-sm text-slate-900";
type Props={review:ReviewState;duration:number;change:(value:ReviewState)=>void;busyChange?:(busy:boolean)=>void};

export default function ImportChecks({review:r,duration,change,busyChange}:Props){
  const active=useRef<AbortController|null>(null);
  const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
  const {stops,missing,errors}=planReview(r.items,r.start,duration);
  const remaining=stops.filter(s=>s.dates.length>0&&!r.results.some(c=>c.place===s.place));
  const count=remaining.length;
  const flagged=r.results.filter(hasDateWarning).length;
  const pendingDates=remaining.some(s=>specialDates(s.observances).length>0);
  function edit(items:Item[],start=r.start){
    setMessage("");
    change({...r,items,start,confirmed:false,results:[]});
  }
  function row(index:number,delta:Partial<Item>){
    edit(r.items.map((x,i)=>i===index?{...x,...delta}:x));
  }
  async function search(){
    if(active.current||!r.confirmed||errors.length||!remaining.length)return;
    const ctrl=new AbortController();
    active.current=ctrl;setBusy(true);busyChange?.(true);setMessage("");
    const results=r.results.slice();
    try{
      for(let i=0;i<remaining.length;i+=3){
        if(i)await new Promise(resolve=>setTimeout(resolve,1100));
        if(ctrl.signal.aborted)break;
        const batch=remaining.slice(i,i+3).map(({place,dates})=>({place,dates}));
        const res=await fetch("/api/admin/epoch-ai/tour-import",{
          method:"POST",credentials:"same-origin",cache:"no-store",signal:ctrl.signal,
          headers:{"Content-Type":"application/json"},body:JSON.stringify({mode:"import-checks",stops:batch})
        });
        const body=await res.json() as {checks?:JourneyCheck[];error?:string};
        if(ctrl.signal.aborted)break;
        const checked=body.checks;
        if(!res.ok||!Array.isArray(checked)||checked.length!==batch.length||
          checked.some((x,j)=>x.place!==batch[j].place||x.local.join()!==batch[j].dates.join()))
          throw Error(body.error||"Check incomplete. Review the places still outstanding.");
        results.push(...checked);
        change({...r,results:results.slice()});
      }
    }catch(e){
      if(!ctrl.signal.aborted)setMessage(e instanceof Error?e.message:"Check interrupted.");
    }finally{
      if(active.current===ctrl){
        active.current=null;setBusy(false);busyChange?.(false);
        if(ctrl.signal.aborted)setMessage("Stopped. Completed checks remain visible. Searches already sent may be billed.");
      }
    }
  }
  return <section className="my-4 space-y-3 rounded-xl border border-slate-300 bg-white p-4 text-sm text-slate-800">
    <h3 className="text-lg font-bold text-[#001F3F]">Special dates and hotel demand</h3>
    <p>Check all visits, day trips and transit stops against the source. Edit the search list without changing the imported itinerary. Results last only for this session.</p>
    {r.notes.filter(n=>!r.start||!n.startsWith("Enter Day 1")).map(n=><p key={n} className="text-amber-900">{n}</p>)}
    <fieldset disabled={busy} className="space-y-2">
      <label className="block max-w-xs font-semibold">Calendar date of Day 1
        <input type="date" value={r.start} className={field} onChange={e=>edit(r.items,e.target.value)}/></label>
      <p>Use public places only. Enter days such as 2–4, 7. Multiple cities may share a day.</p>
      {r.items.map((x,i)=><div key={i} className="grid items-end gap-2 sm:grid-cols-[2fr_1fr_auto]">
        <label>City, Country<input className={field} aria-label={"City and country "+(i+1)} value={x.place} autoComplete="off"
          maxLength={70} placeholder="Rome, Italy" onChange={e=>row(i,{place:e.target.value})}/></label>
        <label>Visit days<input className={field} aria-label={"Visit days "+(i+1)} value={x.days} maxLength={180}
          placeholder="2–4, 7" onChange={e=>row(i,{days:e.target.value})}/></label>
        <button type="button" className={actionButtonClass("danger")} aria-label={"Remove search row "+(i+1)}
          onClick={()=>edit(r.items.filter((_,j)=>i!==j))}>Remove</button>
      </div>)}
      <button type="button" className={actionButtonClass("review")} disabled={r.items.length>=120}
        onClick={()=>edit([...r.items,{place:"",days:""}])}>Add a stop</button>
      {errors.map(e=><p className="text-amber-900" key={e}>{e}</p>)}
      {!!missing.length&&<p className="font-medium text-amber-900">No stop listed for days {missing.join(", ")}. Confirm flight-only days and add any missing places.</p>}
      {!r.start&&<p className="text-amber-900">Dates are open. Enter Day 1 for optional event searches.</p>}
      {pendingDates&&<p className="rounded-lg bg-amber-50 p-3 text-amber-950">{peakMessage}</p>}
      {stops.map(s=><div key={s.place} className="border-l-2 border-blue-500 pl-2">
        <strong>{s.place}</strong> · Days {s.days.join(", ")} {s.dates.length>0&&" · "+s.dates.join(", ")}
        {!r.results.some(c=>c.place===s.place)&&s.observances.map(n=><p key={n} className="font-semibold text-slate-900">{n}</p>)}
      </div>)}
      {remaining.length>0&&<>
        <label className="flex items-start gap-2 font-medium">
          <input type="checkbox" className="mt-1" checked={r.confirmed} disabled={!!errors.length}
            onChange={e=>change({...r,confirmed:e.target.checked})}/>
          I checked the cities, countries and visit days. Only public place names are listed.
        </label>
        <p>Optional local events search · up to {count} Brave {count===1?"search":"searches"} using public place names and visit months. Charges may apply. This step sends no file or itinerary to search providers.</p>
        <button type="button" className={actionButtonClass("review")} onClick={()=>void search()} disabled={!r.confirmed||!!errors.length||busy}>
          {busy?"Checking…":r.results.length?"Check remaining places":"Check local events"}</button>
      </>}
      {!remaining.length&&!!r.results.length&&<button type="button" className={actionButtonClass("secondary")} onClick={()=>edit(r.items)}>Clear results for a fresh check</button>}
    </fieldset>
    {busy&&<button type="button" className={actionButtonClass("attention")} onClick={()=>active.current?.abort()}>Stop searches</button>}
    {message&&<p role="alert" className="text-red-900">{message}</p>}
    {!!r.results.length&&<p role="status" className="text-sm text-slate-800">
      {r.results.length} of {stops.length} stops reviewed · {flagged} with possible peak demand. Dates stay as requested.
    </p>}
    {r.results.map(c=><div className="space-y-1" key={c.place}>
      <strong>Days {stops.find(s=>s.place===c.place)?.days.join(", ")} · {c.place}</strong>
      <JourneyCheckPanel check={c}/>
    </div>)}
  </section>;
}
