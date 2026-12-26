"use client";
import { useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { massDay, type MassSuggestions } from "@/lib/epoch-ai/hotelChurchPlan";

export function ChurchResults({churchResult,massDate}:{churchResult:MassSuggestions;massDate:string}){
  return <div className="space-y-2" aria-live="polite">
          {churchResult.existing.length>0 ? <div className="rounded-lg border bg-amber-50 p-3">
            <strong>This tour already has Mass arrangements on this date. Review them before making another request.</strong>
            {churchResult.existing.map((r,i)=><p key={i}>{r.churchName} · {r.status} {r.massTime||""}</p>)}
          </div> : <>
            <h3 className="font-semibold">Churches to contact for private Mass · {massDate}</h3>
            {churchResult.choices.map((choice,index)=><article key={choice.name} className="rounded-lg border bg-sky-50 p-3">
              <h4 className="font-semibold text-slate-900">{index===0?"First choice":"Alternative"} · {choice.name}</h4>
              <p>{choice.timing} · {choice.basis}</p>
              {choice.reviewed && <p>Active Catholic venue in Church CRM</p>}
              {choice.source && <a href={choice.source} target="_blank" rel="noopener noreferrer" className="font-medium text-blue-800 underline">Review source</a>}
            </article>)}
            {!churchResult.choices.length && <p>No suitable church found in this search. Check the diocese before deciding that a church is unavailable.</p>}
            {churchResult.incomplete && <p className="text-amber-900">Public search incomplete. Check the current parish calendar.</p>}
            {churchResult.choices.length>0 && <details className="rounded-lg border p-3">
              <summary className="cursor-pointer font-semibold text-blue-800">Preview private Mass request</summary>
              <p className="mt-2">Would it be possible for our accompanying priest to celebrate a private Mass for our pilgrimage group on {massDate} at {churchResult.choices[0].name}? Please advise available times, chapel capacity, access, required priest documents and any customary donation.</p>
            </details>}
            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer font-semibold text-blue-800">If private Mass is unavailable · English Mass and concelebration ({churchResult.english.length})</summary>
              {churchResult.english.map(choice=><div className="mt-2" key={choice.name}>
                <strong>{choice.name}</strong> · {choice.timing} · {choice.basis}{" "}
                {choice.source && <a href={choice.source} target="_blank" rel="noopener noreferrer" className="text-blue-800 underline">Review timetable</a>}
              </div>)}
              {!churchResult.english.length && <p>No English Mass timetable verified for this day. Check directly with the diocese.</p>}
              <p className="mt-2">Please confirm the English Mass time on {massDate}. May our group attend and may our accompanying priest concelebrate? Please advise any documents required.</p>
            </details>
            <p className="text-xs text-slate-700">For review only. The parish must confirm the group, time and permission for our priest. No request has been sent.</p>
          </>}
        </div>;
}

export default function ChurchSearch({tourId,start,initialCity="",initialCountry=""}:{tourId:string;start:string;initialCity?:string;initialCountry?:string}){
  const [date,setDate]=useState(start);
  const [city,setCity]=useState(initialCity);
  const [country,setCountry]=useState(initialCountry);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const [result,setResult]=useState<MassSuggestions>();
  const info=massDay(date);
  const input="mt-1 block w-full rounded-md border border-slate-400 bg-white p-2";
  function reset(){setError(false);setResult(undefined);}
  async function search(){
    if(!info||info.blocked||busy||!city.trim()||!country.trim())return;
    reset(); setBusy(true);
    try{
      const response=await fetch("/api/admin/epoch-ai/hotel-research/church",{method:"POST",cache:"no-store",
        headers:{"Content-Type":"application/json"},body:JSON.stringify({tourId,city:city.trim(),country:country.trim(),date})});
      if(!response.ok)throw new Error();
      const data:MassSuggestions=await response.json();
      if(!Array.isArray(data.choices)||!Array.isArray(data.existing)||!Array.isArray(data.english))throw new Error();
      setResult(data);
    }catch{setError(true);}finally{setBusy(false);}
  }
  return <div className="space-y-3 text-sm">
    <p>Check the parish for private Mass with the accompanying priest first. If unavailable, check English Mass for concelebration or request a private room directly from the hotel.</p>
    <p className="text-slate-600">Search checks this whole tour for existing arrangements. Only enter public place names for church research.</p>
    <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-3">
      <label>City<input className={input} maxLength={80} value={city} onChange={e=>{reset();setCity(e.target.value);}}/></label>
      <label>Country<input className={input} maxLength={80} value={country} onChange={e=>{reset();setCountry(e.target.value);}}/></label>
      <label>Mass date<input className={input} type="date" value={date} onChange={e=>{reset();setDate(e.target.value);}}/></label>
    </fieldset>
    {info?.calendar.length?<p>{info.calendar.join(" · ")} {info.blocked?"Plan the liturgy separately.":"Verify the parish timetable."}</p>:null}
    <button type="button" disabled={busy||!info||info.blocked||!city.trim()||!country.trim()} className={actionButtonClass("review")} onClick={()=>void search()}>{busy?"Checking…":"Suggest a church for private Mass"}</button>
    {error&&<p role="alert">Church search unavailable. Check place names and the date or review Church CRM.</p>}
    {result&&<ChurchResults churchResult={result} massDate={date}/>}
  </div>;
}
