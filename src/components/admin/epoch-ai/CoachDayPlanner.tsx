"use client";

import { useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { planCoachDay, type Stop } from "@/lib/epoch-ai/coachTiming";

type Leg={from:string;to:string;drivingMinutes:number|null;coachAccess?:string};
const field="block w-full rounded border border-slate-400 bg-white p-1.5 text-sm";
function minutes(raw:string){
  return /^\d{1,4}$/.test(raw)?Number(raw):null;
}

export function CoachTimeline({legs,kind,manual=false}:{legs:Leg[];kind?:string;manual?:boolean}){
  const [start,setStart]=useState("08:30");
  const [rows,setRows]=useState<Stop[]>(()=>legs.map(l=>({
    to:l.to,drive:l.drivingMinutes,delay:null,stay:null,fixed:"",activity:"Stop",rest:false
  })));
  function change(i:number, patch:Partial<Stop>){
    setRows(old=>old.map((s,k)=>k===i?{...s,...patch}:s));
  }
  const result=planCoachDay(start,rows,kind);
  return <div onKeyDown={e=>{if(e.key==="Enter"&&e.target instanceof HTMLInputElement)e.preventDefault();}} className="space-y-2 rounded-lg border bg-slate-50 p-3 text-xs">
    <strong>{manual?"Operator or historical input":"HERE private coach · beta estimate"} · provisional day plan</strong>
    <p>Use one time zone. Start at the first coach departure. Enter every delay and stop duration, including 0 when applicable. Include borders, traffic and parking in delays, and walking, service and boarding in the stay. Separate appointments need separate stops.</p>
    <label className="block max-w-40">Depart {legs[0].from}<input type="time" className={field} value={start} onChange={e=>setStart(e.target.value)}/></label>
    {rows.map((s,i)=>{
      const time=result.timeline[i];
      return <div key={i} className="space-y-2 border-t pt-2">
        <strong>{i+1} · {s.to}</strong>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          {(["drive","delay","stay"] as const).map(k=><label key={k}>{{drive:"Drive",delay:"Delay",stay:"Stay"}[k]} · min
            <input className={field} inputMode="numeric" placeholder="Unknown" readOnly={k==="drive"&&!manual}
              value={s[k]??""} onChange={e=>change(i,{[k]:minutes(e.target.value)})}/></label>)}
          <label>Activity<select className={field} value={s.activity} onChange={e=>change(i,{activity:e.target.value as Stop["activity"],rest:false})}>
            {["Stop","Visit","Lunch","Mass","Comfort"].map(a=><option key={a}>{a}</option>)}</select></label>
          <label>Fixed start<input className={field} type="time" value={s.fixed} onChange={e=>change(i,{fixed:e.target.value})}/></label>
        </div>
        <label><input type="checkbox" checked={s.rest} onChange={e=>change(i,{rest:e.target.checked})}/> Suitable rest with facilities during this stop (30+ min)</label>
        <p className="font-semibold text-blue-900">{time?
          [time.pauses.length?"Suggested 30 min breaks en route at "+time.pauses.join(", "):"", "Arrive "+time.arrival,
          time.wait?"Wait "+time.wait+" min":"",(i===rows.length-1?"Finish ":"Depart ")+time.leave].filter(Boolean).join(" · "):"Timing pending"}</p>
      </div>;
    })}
    {result.elapsed!==undefined&&<strong className="block">{result.driving} min driving · {result.elapsed} min elapsed · {result.breaks} inserted breaks</strong>}
    {result.warnings.map(w=><p key={w} className="text-amber-900">{w}</p>)}
    <p>Break clocks assume delays at the end of each leg. Validate actual crossings, time zones, stop locations, coach access and driver hours with the operator. Include the hotel as the final stop on overnight days.</p>
  </div>;
}

export default function CoachDayPlanner({day,kind}:{day:number;kind:string}){
  const [places,setPlaces]=useState("");
  const [ok,setOk]=useState(false);
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<{legs:Leg[];manual:boolean;warnings:string[]}>();
  const [error,setError]=useState("");
  const stops=places.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const valid=stops.length>=2&&stops.length<=7&&stops.every(s=>s.length>=2&&s.length<=120);
  async function check(){
    if(!valid||busy||!ok)return;
    setBusy(true);setResult(undefined);setError("");
    try{
      const response=await fetch("/api/admin/epoch-ai/multi-route-check",{
        method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",credentials:"same-origin",
        body:JSON.stringify({day,stops,visitMinutes:null,massMinutes:null,lunchMinutes:null,operationalBufferMinutes:null,fixedAppointments:true})
      });
      const r=await response.json();
      if(!response.ok||r.transportMode!=="privateBus"||!Array.isArray(r.legs)||r.legs.length!==stops.length-1||
        r.legs.some((l:Leg,i:number)=>l.from!==stops[i]||l.to!==stops[i+1]||l.coachAccess!=="unverified"||
         l.drivingMinutes===null||!Number.isInteger(l.drivingMinutes)||l.drivingMinutes<=0)){
        setError("No usable coach estimate. Resolve restrictions, ambiguous stops or service access with the operator before scheduling.");return;
      }
      setResult({legs:r.legs,manual:false,warnings:(r.report?.warnings??[]).filter((w:string)=>/^Leg \d+:/.test(w))});
    }catch{setError("Coach estimate unavailable. Check with the operator.");}
    finally{setBusy(false);}
  }
  return <div className="space-y-2 rounded border bg-white p-3">
    <p>Enter origin, stops and destination in order. Prefer recent comparable Epoch coach records. Use separate rows for lunch, Mass and visits. Only the HERE button sends the entered public stops for estimates. Charges may apply.</p>
    <label className="block">2–7 public places, one per line, with country
      <textarea className={field} rows={4} disabled={busy} value={places} onChange={e=>{
        setPlaces(e.target.value);setOk(false);setResult(undefined);setError("");
      }}/></label>
    <label className="block"><input type="checkbox" disabled={busy} checked={ok} onChange={e=>setOk(e.target.checked)}/> I checked all locations and included no personal information.</label>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={actionButtonClass("secondary")} disabled={!valid||busy} onClick={()=>{
        setError("");setResult({manual:true,warnings:[],legs:stops.slice(1).map((to,i)=>({from:stops[i],to,drivingMinutes:null}))});
      }}>Enter operator times</button>
      <button type="button" className={actionButtonClass("review")} disabled={!ok||!valid||busy} onClick={check}>{busy?"Checking…":"Check private coach with HERE"}</button>
    </div>
    {error&&<p role="alert" className="text-red-800">{error}</p>}
    {result&&<>{result.warnings.map(w=><p key={w} className="text-amber-900">{w}</p>)}
      <CoachTimeline key={String(result.manual)} legs={result.legs} manual={result.manual} kind={kind}/></>}
  </div>;
}
