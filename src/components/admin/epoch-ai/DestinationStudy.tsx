"use client";

import { useId, useEffect, useRef, useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import type { Concept } from "@/lib/epoch-ai/creativeConcepts";
import type { ItineraryDraft, ItineraryReview } from "@/lib/epoch-ai/itineraryReview";
import { publicPlace, researchThemes, type Study, type PublicFindings } from "@/lib/epoch-ai/destinationResearch";

type Proposal={study:Study;draft:ItineraryDraft;review:ItineraryReview};
const control="mt-1 block w-full rounded-lg border border-slate-400 bg-white p-2 text-sm font-normal text-slate-900";
const months=["Open dates","January","February","March","April","May","June","July","August","September","October","November","December"];
function EvidencePanel({e}:{e:PublicFindings}){
  return <details className="rounded-lg border border-slate-300 p-3">
    <summary className="cursor-pointer font-semibold">Research sources ({e.sources.length}) · {e.checked.slice(0,10)} UTC</summary>
    <p className="my-2">Search excerpts only. Open each external source to check its authority and current details.</p>
    <ul className="space-y-1">{e.sources.map(s=><li key={s.id}>
      <a className="text-blue-800 underline" href={s.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
        {s.id} · {s.kind} · {s.host} ↗</a>
    </li>)}</ul>
    <p className="mt-3 font-semibold">Operator comparison · {e.market.distinctDomains} domains</p>
    <p>Durations mentioned in excerpts (days) — {e.market.lengths.join(", ")||"none found"}</p>
    <p>Topics — {e.market.topics.join(", ")||"none identified"}</p>
    <p>Sites also mentioned by both operators — {e.market.recurringSites.join(", ")||"none identified"}</p>
    <p className="mt-1 text-xs">A duration may refer to a different program. Check inclusions and flight days before comparing.</p>
  </details>;
}
function Preview({proposal}:{proposal:Proposal}){
  const {study:{plan},draft,review}=proposal;
  const notes=[...review.cautions,...draft.reviewNotes];
  return <div className="space-y-3">
    <h3 className="text-lg font-bold text-[#001F3F]">Proposed pilgrimage · {draft.days.length} days · {review.hotelNights} hotel nights</h3>
    {review.blocking.length>0&&<div role="alert" className="rounded-lg bg-red-50 p-3 text-red-900"><strong>Needs revision before use</strong>
      {review.blocking.map((msg,i)=><p key={i}>{msg}</p>)}</div>}
    <div className="space-y-2 rounded-lg bg-blue-50 p-3">
      <p><strong>Why this route</strong> — {plan.purpose}</p>
      <p><strong>Length and alternative</strong> — {plan.tradeoff}</p>
      <p><strong>A moment for this group</strong> — {plan.experience}</p>
    </div>
    <p>{draft.journeyOverview}</p>
    <ol className="space-y-2">{draft.days.map(day=><li key={day.day} className="rounded-lg border bg-white p-3">
      <h4 className="font-bold">Day {day.day} · {day.title}</h4>
      <p className="my-1">{day.description}</p>
      {day.overnight&&<p><strong>Overnight</strong> — {day.overnight}</p>}
      {day.massPlan&&<p><strong>Mass</strong> — {day.massPlan}</p>}
      {plan.visits.filter(v=>v.day===day.day).map((v,i)=><p key={i} className="mt-1 text-blue-900"><strong>{v.site} [{v.sourceId}]</strong> — {v.reason}</p>)}
      <details className="mt-1"><summary className="cursor-pointer font-medium">Lunch, rest and transfers</summary>
        <p>{day.lunchPlan}</p><p>{day.comfortBreakPlan}</p><p>{day.logistics}</p>
      </details>
    </li>)}</ol>
    <p><strong>Services to investigate</strong> — {plan.services}</p>
    <div className="rounded-lg bg-amber-50 p-3 text-amber-950"><strong>Verify before quoting</strong>
      <p>{plan.verify}</p>{notes.map((note,i)=><p key={i}>{note}</p>)}</div>
  </div>;
}
export default function DestinationStudy({idea,onClose}:{idea?:Concept;onClose?:()=>void}){
  const panelId=useId();
  const [open,setOpen]=useState(Boolean(idea)),[busy,setBusy]=useState(false);
  const [error,setError]=useState(""),[proposal,setProposal]=useState<Proposal|null>(null);
  const [evidence,setEvidence]=useState<PublicFindings|null>(null);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
  function reset(){setProposal(null);setEvidence(null);setError("");}
  async function research(form:HTMLFormElement){
    if(active.current)return;
    reset();
    const data=new FormData(form);
    const destination=String(data.get("destination")||"").trim();
    if(!publicPlace(destination)){setError("Use a public place name, such as a city or country, without dates or links.");return;}
    const controller=new AbortController();
    active.current=controller;setBusy(true);
    try{
      const res=await fetch("/api/admin/epoch-ai/itinerary",{
        method:"POST",cache:"no-store",signal:controller.signal,headers:{"Content-Type":"application/json"},
        body:JSON.stringify({mode:"research",idea,destination,theme:data.get("theme"),duration:Number(data.get("duration")),
          flightConvention:data.get("flightConvention"),group:Number(data.get("group")),month:Number(data.get("month"))}),
      });
      const result=await res.json() as Partial<Proposal>&{error?:string;evidence?:PublicFindings};
      if(controller.signal.aborted)return;
      if(!res.ok||!result.study||!result.draft||!result.review){
        setEvidence(result.evidence??null);setError(result.error||"Research did not return a complete proposal.");return;
      }
      setEvidence(result.study);setProposal({study:result.study,draft:result.draft,review:result.review});
    }catch{if(!controller.signal.aborted)setError("Research was interrupted. No draft saved. A provider may have processed the request.");}
    finally{if(active.current===controller){active.current=null;setBusy(false);}}
  }
  return <div className="mt-3 text-sm text-slate-800">
    {idea?<button type="button" disabled={busy} className={actionButtonClass("secondary")} onClick={()=>{
      if(!(proposal||evidence)||window.confirm("Discard this research preview and return to the three ideas?"))onClose?.();
    }}>Return to ideas</button>:<button type="button" className={actionButtonClass("review")} aria-expanded={open} aria-controls={panelId}
      onClick={()=>setOpen(v=>!v)}>{open?"Hide destination research":"Research a destination"}</button>}
    <section id={panelId} hidden={!open} className="mt-3 space-y-3 rounded-xl border border-slate-300 bg-slate-50 p-4">
      <h3 className="text-base font-bold text-[#001F3F]">Research and recommend a pilgrimage</h3>
      <p>Internal preview only. Your working itinerary stays separate. Changing the brief, leaving this tool or reloading can clear the preview.</p>
      {idea&&<p>Land days start on arrival. Add one day to the total if you choose the overnight US flight.</p>}
      <form onChange={reset} onSubmit={event=>{event.preventDefault();void research(event.currentTarget);}}>
        <fieldset disabled={busy} className="grid gap-3 font-semibold sm:grid-cols-2 lg:grid-cols-3">
          <label>Public destination<input className={control} name="destination" defaultValue={idea?.destination} readOnly={!!idea} required maxLength={70} autoComplete="off" placeholder="City or country" /></label>
          <label>Spiritual focus<select className={control} name="theme" defaultValue={researchThemes[4]}>
            {researchThemes.map(t=><option key={t}>{t}</option>)}</select></label>
          <label>First day<select className={control} name="flightConvention" defaultValue={idea?"arrival_day1":""} required>
            <option value="" disabled>Choose the start</option><option value="usa_outbound">Overnight flight from USA</option>
            <option value="arrival_day1">Arrive at destination</option></select></label>
          <label>Total days<input className={control} name="duration" type="number" required min={4} max={30} defaultValue={idea?.days??12}/></label>
          <label>Pilgrims<input className={control} name="group" type="number" required min={1} max={500} defaultValue={30}/></label>
          <label>Month<select className={control} name="month">{months.map((m,i)=><option key={m} value={i}>{m}</option>)}</select></label>
        </fieldset>
        <p className="my-3">Use public place names only. No private details. Brave receives up to four public searches. OpenAI receives the planning fields and filtered research for up to one proposal. Charges may apply.</p>
        <button type="submit" disabled={busy} className={actionButtonClass("review")}>{busy?"Preparing proposal…":"Research & propose"}</button>
      </form>
      <p role="status">{busy?"Researching public sources. Please keep this page open.":proposal?"Preview ready. No bookings, requests or saved changes.":""}</p>
      {error&&<p role="alert" className="font-semibold text-red-800">{error}</p>}
      {evidence&&<><p className="font-semibold">Treat all visits, Mass arrangements, access and travel times as provisional.</p>
        {evidence.gaps.map(g=><p className="text-amber-900" key={g}>{g}</p>)}<EvidencePanel e={evidence}/></>}
      {proposal&&<Preview proposal={proposal}/>}
    </section>
  </div>;
}
