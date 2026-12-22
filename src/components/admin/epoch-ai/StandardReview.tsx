"use client";

import Link from "next/link";
import { useState } from "react";
import { reviewStandard, type Scope } from "@/lib/epoch-ai/standardReview";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import CoachDayPlanner from "./CoachDayPlanner";

const checks=[
  ["Purpose and route","Planner","Give every major visit a reason, preserve the requested duration, prioritize the main shrines and reflection, and minimize backtracking. Check pilgrimage dates, gateways, admission slots, queues, walking and rest."],
  ["Spiritual program","Spiritual director","One Mass per regular Catholic day. Check arrival and departure feasibility, special liturgies, venue, language, priest, original celebret, request status, permission, time, contact and offering. Allow morning Rosary, prayer, confession and reflection."],
  ["People and transport","Operations","Keep the same exclusive private coach and Tour Manager from arrival through departure. Check border and ferry access, operator hours, vehicle condition and amenities, guide appointments, staff lodging and meals, headsets, spares and returns."],
  ["Pace and route evidence","Tour Manager","Compare dated coach records and estimates, including weather, borders, luggage, accessible stops, toilets, group capacity and meal service. Verify opening, parking, safe walking, queues and boarding. Record actual timings and venue feedback separately."],
  ["Hotels","Procurement","Confirm dated room block, room types, central or practical four-star location, lift, ramps, walk-in showers, breakfast service, check-in/out, unloading and parking. Check exact alternate walking route, grade, steps and luggage arrangements. Record porterage scope, status, cost and prebooking."],
  ["Meals and costing","Costing","Reconcile nights, pilgrim and staff meals, HB, drinks, farewell dinner, included lunches and city tax basis. Confirm breakfast times, allergies and late service. Count extras once and use separate staff and pilgrim quantities."],
  ["Agent version","Editor","Keep dated headings, route, overnight city, significance, accessible alternatives and inclusions consistent with the quotation and PDF. Remove private contacts, cost details and unsupported promises. Keep operational times in the staff copy."],
  ["Changes and release","Admin","Protect the master and dated client version. Recheck hotels, meals, coach days, staffing, Mass, tickets, pricing and availability after changes. Record Admin approval separately before publication or booking."],
  ["Departure and daily operation","Tour Manager","Prepare the group summary, emergency contacts, private rooming list, appointments, references, payment owners and vouchers. Verify each checked bag with its owner and recount at departures. Brief pilgrims daily and plan alternatives for delays, closures and emergencies."],
  ["After return","Operations","Collect receipts, reconcile payments and incidents, record actual routes, supplier performance, feedback and improvements in the operational records. Separate suggested venues from tested stops."]
] as const;
type Note={state:string;reference:string;owner:string;reason:string;impact:string;mitigation:string;approval:string;date:string};
const blank:Note={state:"Open",reference:"",owner:"",reason:"",impact:"",mitigation:"",approval:"",date:""};
function complete(n:Note){
  return Boolean(n.reference.trim()&&n.owner.trim()&&n.date&&(n.state==="Evidence recorded"||
    (n.state==="Exception recorded"&&n.reason.trim()&&n.impact.trim()&&n.mitigation.trim()&&n.approval.trim())));
}

function Review({scope,planner}:{scope:Scope;planner:boolean}){
  const {days,nights,full,operating,findings}=reviewStandard(scope);
  const [notes,setNotes]=useState<Record<number,Note>>({});
  const [filter,setFilter]=useState("All");
  const [ref,setRef]=useState("");
  const records=[...findings,...checks.map(([where,owner,action])=>({where,owner,action,status:"Review checklist"}))];
  const open=records.filter((_,i)=>!complete(notes[i]??blank)).length;
  function download(){
    const data={standard:"Epoch Journey Design v1.0",reference:ref,created:new Date().toISOString(),
      purpose:"Internal working notes only. No approvals or changes executed.",
      records:records.map((item,i)=>({...item,note:notes[i]??null,complete:complete(notes[i]??blank)}))};
    const link=document.createElement("a");
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
    link.href=url;link.download="Epoch-Standard-Review.json";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <details onKeyDown={e=>{if(e.key==="Enter"&&e.target instanceof HTMLInputElement)e.preventDefault();}} className="my-3 rounded-xl border border-blue-200 bg-white p-3 text-sm text-slate-800">
    <summary className="cursor-pointer font-semibold text-blue-950">The Epoch Standard · {findings.length} findings · {checks.length} operational checks</summary>
    <div className="mt-3 space-y-3">
      <p>Detected {days.length} days · {operating} likely land days · {full} full days · {nights} identified hotel nights. Check the original, especially unlabelled days, flights and ferries. Counts are provisional.</p>
      <p className="text-xs">Internal review only. A missing detail may be in the operator copy. Enter evidence references without personal information. Changes to the source or leaving this page reset these working notes. Download them first. Recording an exception here grants no approval.</p>
      <Link href="/admin/mass-arrangements#churches" target="_blank" rel="noopener noreferrer" className={actionButtonClass("review")}>Check Church CRM and Mass arrangements ↗</Link>
      {planner&&days.length>0&&<details className="rounded-lg bg-blue-50 p-3">
        <summary className="cursor-pointer font-semibold">Plan departure, breaks and arrival</summary>
        <p className="my-2">Working timings stay on this page and are separate from the review log.</p>
        {days.map((d,i)=>d.kind!=="flight_only"&&d.day>0&&d.day<=40&&<details className="border-t py-2" key={i}>
          <summary className="cursor-pointer">Day {d.day} · {d.heading.replace(/^Day\s+\d+\W*/i,"")}</summary>
          <p className="my-2 whitespace-pre-line">{d.block}</p>
          <CoachDayPlanner day={d.day} kind={d.kind}/>
        </details>)}
      </details>}
      <div className="flex flex-wrap items-center gap-3">
        <label>Show <select value={filter} className="rounded border p-1" onChange={e=>setFilter(e.target.value)}>
          {["All","Open","Confirmed issue","Needs confirmation","Acceptable exception","Review checklist"].map(v=><option key={v}>{v}</option>)}
        </select></label><span>{open} awaiting documentation</span>
      </div>
      <div className="max-h-96 divide-y overflow-auto">
        {records.map((f,i)=>{
          const n=notes[i]??blank;
          if(filter!=="All"&&(filter==="Open"?complete(n):f.status!==filter))return null;
          function edit(key:keyof Note,value:string){setNotes(old=>({...old,[i]:{...n,[key]:value}}));}
          return <div key={i} className="space-y-1 py-2">
            <p className={f.status==="Confirmed issue"?"font-semibold text-red-800":"font-medium text-amber-900"}>{f.where} · {f.status} · {f.owner}</p>
            <p>{f.action}</p>
            <details>
              <summary className="cursor-pointer text-blue-800">{complete(n)?n.state:"Record evidence or an exception"}</summary>
              <label>Record <select className="rounded border p-1" value={n.state} onChange={e=>edit("state",e.target.value)}>
                <option>Open</option><option>Evidence recorded</option><option>Exception recorded</option>
              </select></label>
              <div className="grid gap-2 py-2 sm:grid-cols-2">
                {(Object.entries({owner:"Action owner",reference:"Day, property and dated source or request status",date:"Review date",
                  reason:"Exception reason",impact:"Pilgrim impact",mitigation:"Mitigation",approval:"Existing approval reference"}) as [keyof Note,string][])
                  .filter(([key])=>n.state==="Exception recorded"||["owner","reference","date"].includes(key))
                  .map(([key,label])=><label key={key}>{label}<input className="block w-full rounded border p-1"
                    type={key==="date"?"date":"text"} maxLength={400} value={n[key]} onChange={e=>edit(key,e.target.value)}/></label>)}
              </div>
            </details>
          </div>;
        })}
      </div>
      <div className="flex flex-wrap items-end gap-2"><label>Journey and version<input className="block rounded border p-1" value={ref} maxLength={120} onChange={e=>setRef(e.target.value)}/></label>
        <button type="button" className={actionButtonClass("review")} disabled={!ref.trim()} onClick={download}>Download internal review log</button>
      </div>
    </div>
  </details>;
}
export default function StandardReview({planner=true,version="",...scope}:Scope&{planner?:boolean;version?:string}){
  return <Review key={JSON.stringify([version,scope,Array.from(scope.boardDates??[])])} scope={scope} planner={planner}/>;
}
