"use client";

import { useEffect, useRef, useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { eligible, type JourneyCheck } from "@/lib/epoch-ai/journeyChecks";
import JourneyCheckPanel from "./JourneyCheckPanel";
import { angles, conceptOK, perspectives, type Concept } from "@/lib/epoch-ai/creativeConcepts";
import DestinationStudy from "./DestinationStudy";

type Results={ideas:Concept[];checks:JourneyCheck[];recommendation:{index:number}|null};
export default function PilgrimageDevelopment(){
  const [start,setStart]=useState("");
  const [audience,setAudience]=useState<string>(perspectives[0]);
  const [ideas,setIdeas]=useState<Results|null>(null);
  const [choice,setChoice]=useState<Concept|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{active.current?.abort();active.current=null;},[]);
  async function propose(){
    if(active.current||choice||ideas)return;
    const request=new AbortController();active.current=request;
    setError("");setBusy(true);
    try{
      const response=await fetch("/api/admin/epoch-ai/itinerary",{method:"POST",headers:{"Content-Type":"application/json"},
        cache:"no-store",signal:request.signal,body:JSON.stringify({mode:"ideas",audience,screening:true,start:start||undefined})});
      const reply=await response.json() as Results&{error?:string};
      if(request.signal.aborted)return;
      if(response.ok&&reply.ideas?.length===3&&reply.checks?.length===3&&reply.ideas.every((c,i)=>conceptOK(c)&&reply.checks[i]?.place===c.destination))setIdeas(reply);
      else setError(reply.error||"No complete set of three concepts was returned.");
    }catch{if(!request.signal.aborted)setError("The request was interrupted. The provider may have processed it.");}
    finally{if(active.current===request){active.current=null;setBusy(false);}}
  }
  function pick(idea:Concept){
    setChoice(idea);
    requestAnimationFrame(()=>{document.getElementById("develop-choice")?.focus();});
  }
  return <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-800">
    <h2 className="text-xl font-bold text-[#001F3F]">What pilgrimage should we create next?</h2>
    <p>Start anywhere. Explore an unfamiliar destination, a fresh perspective on a familiar place and an unexpected connection.</p>
    {!ideas&&<div className="space-y-3">
      <label className="block font-semibold">Who is it for?
        <select className="mt-1 block w-full max-w-lg rounded-lg border border-slate-400 p-2" disabled={busy} value={audience}
          onChange={e=>setAudience(e.target.value)}>{perspectives.map(a=><option key={a}>{a}</option>)}</select>
      </label>
      <label className="block font-semibold">Optional local arrival date
        <input type="date" disabled={busy} value={start} onChange={e=>setStart(e.target.value)}
          className="mt-1 block rounded-lg border border-slate-400 p-2" /></label>
      <p>One OpenAI request with audience and optional arrival date. U.S. State Department country advisories are required. Brave receives up to {start?6:3} searches about public destinations and applicable months. Charges may apply. No private drafts.</p>
      <button className={actionButtonClass("review")} type="button" disabled={busy} onClick={propose}>
        {busy?"Developing ideas…":"Suggest and check three pilgrimages"}</button>
    </div>}
    <p role="status">{busy?"Preparing concepts. Keep this page open.":""}</p>
    {error&&<p role="alert" className="text-red-800">{error}</p>}
    {ideas&&<>
      {ideas.recommendation&&eligible(ideas.checks[ideas.recommendation.index-1])?
        <p className="rounded-lg bg-blue-50 p-3"><strong>First to research · {ideas.ideas[ideas.recommendation.index-1].title}</strong> · Provisional only. Review sources before planning.</p>:
        <p className="rounded-lg bg-amber-50 p-3">No recommendation. The preferred concept needs further checks.</p>}
      <p className="text-amber-900">Unverified concepts. Compare with past programs and check sources. All previews disappear on reload.</p>
      <div className="grid gap-3 xl:grid-cols-3">{ideas.ideas.map((c,i)=><article key={c.title} className="flex flex-col gap-3 rounded-xl border border-slate-300 p-4">
        <p className="font-semibold text-blue-800">{angles[i]}</p>
        <h3 className="text-lg font-bold">{ideas.checks[i].status==="review"?c.title:"Destination held for review"}</h3>
        <p>{c.destination} · {c.days} land days</p>
        <JourneyCheckPanel check={ideas.checks[i]}/>
        {ideas.checks[i].status==="review"&&<>
        <p className="italic">{c.question}</p><p>{c.connection}</p>
        <p><strong>On the journey</strong> — {c.encounter}</p>
        <p><strong>Back home</strong> — {c.home}</p>
        <p><strong>Check first</strong> — {c.verify}</p>
        <button className={actionButtonClass("review")+" mt-auto"} type="button" disabled={!!choice} onClick={()=>pick(c)}>
          {choice===c?"Selected":"Open research brief"}</button></>}
      </article>)}</div>
      {!choice&&<button className={actionButtonClass("secondary")} type="button" onClick={()=>setIdeas(null)}>Discard these ideas</button>}
      {choice&&<div id="develop-choice" tabIndex={-1} className="scroll-mt-24 rounded-xl border border-blue-300 p-3">
        <h3 className="font-semibold">Journey Designer · {choice.title}</h3>
        <p>Only this concept and the planning fields go to the next proposal. No search has started.</p>
        <DestinationStudy arrival={start} key={choice.title} idea={choice} onClose={()=>setChoice(null)}/>
      </div>}
    </>}
  </section>;
}
