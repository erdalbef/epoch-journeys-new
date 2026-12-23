"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { draftRate, cents, feeLabel, feeTotal, publicUrl, visitKey, type FeeLead, type FeeList, type FeeRow } from "@/lib/epoch-ai/entranceFees";

import { projectedFees, researchBatchSize, researchQueue, type FeeFinding, type FindingsByKey } from "@/lib/epoch-ai/feeResearch";

type Props={list:FeeList;tourId:string;tourVersion:string;onSaved:(original:FeeRow,saved:FeeRow)=>void};
const field="block mt-1 w-full rounded-md border border-slate-300 bg-white p-2 text-sm font-normal";
const external="text-blue-800 underline underline-offset-2 focus-visible:outline-2";
function Review({row,tourId,tourVersion,onSaved,finding}:Omit<Props,"list">&{row:FeeRow;finding?:FeeFinding}) {
  const price=row.amount===null?finding?.price:undefined;
  const [draft,setDraft]=useState({city:row.city,country:row.country,amount:price?.amount??"",currency:price?.currency??row.currency,
    booking:row.booking?"":finding?.booking??"",source:price?.source??""});
  const [busy,setBusy]=useState(false);
  const [checked,setChecked]=useState(false);
  const [error,setError]=useState("");
  const [leads,setLeads]=useState<FeeLead[]|null>(finding?.leads??null);
  const existing=row.state==="existing";
  function change(key:keyof typeof draft,value:string){
    setDraft(old=>({...old,[key]:value}));setChecked(false);setError("");
    if(key==="city"||key==="country"){
      setLeads(null);
      setDraft(old=>({...old,booking:"",source:"",amount:""}));
    }
  }
  async function submit(action:"search"|"approve"){
    if(busy || (action==="approve"&&(!checked||!valid)))return;
    setBusy(true);setError("");
    const {city,country,amount,currency,booking,source}=draft;
    try{
      const result=await fetch("/api/admin/epoch-ai/entrance-fees",{
        method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({tourId,tourVersion,day:row.day,visit:{name:row.name,city:city.trim(),country:country.trim()},action,
          ...(action==="approve"?{approved:true,version:row.version,amount,currency,booking:booking.trim(),source:source.trim()}:{}),
        }),
      });
      const body=await result.json();
      if(!result.ok)throw Error(body.error||"Check the catalogue and try again.");
      if(action==="search"){setChecked(false);setLeads(body.leads);}
      else onSaved(row,body.row);
    } catch(e){setError(e instanceof Error?e.message:"Check the catalogue and try again.");}
    finally{setBusy(false);}
  }
  const valid=!!draft.city.trim()&&!!draft.country.trim()&&
    (!!draft.amount||!!draft.booking.trim())&&(!draft.amount||cents(draft.amount)!==null)&&
    /^[A-Z]{3}$/.test(draft.currency)&&[draft.booking,draft.source].every(v=>!v.trim()||publicUrl(v.trim()));
  if(row.state==="review")return <a href="/admin/attractions" className={external}>Check possible match in Attractions &amp; Entrance Fees</a>;
  return <fieldset disabled={busy} className="min-w-0 space-y-3 p-3 text-xs text-slate-800">
    <legend className="font-bold">{existing?"Complete missing details":"Add to Attractions & Entrance Fees"} · {row.name}</legend>
    <div className="grid gap-2 sm:grid-cols-2">
      <label>City<input className={field} disabled={existing} value={draft.city} maxLength={100} onChange={e=>change("city",e.target.value)}/></label>
      <label>Country<input className={field} disabled={existing} value={draft.country} maxLength={100} onChange={e=>change("country",e.target.value)}/></label>
    </div>
    {finding?.issue==="conflict"&&<p role="status" className="text-amber-900">Prices differ. Verify the group fee before entering it.</p>}
    {finding?.issue==="unavailable"&&<p role="status">Search unavailable. Try this visit again later.</p>}
    <button type="button" className={actionButtonClass("review")} onClick={()=>void submit("search")}>{leads?"Search again":"Find price & booking page"}</button>
    <p>One Brave search shares the attraction, city and country. Use public names only. Charges may apply.</p>
    {leads && <div className="space-y-2">
      <p>{leads.length?"Check the official rate, dates and group booking terms. Clear any unverified field.":"No results. Enter verified details below."}</p>
      {leads.map(l=>{const rate=draftRate(l.excerpt);return <div className="rounded border bg-white p-2" key={l.url}>
        <a className={external} target="_blank" rel="noopener noreferrer" href={l.url}>{l.title} · {new URL(l.url).hostname}</a>
        <p>{l.excerpt}</p>
        {row.amount===null&&rate&&<button type="button" className={actionButtonClass("review")} onClick={()=>{
          setChecked(false);setError("");setDraft(old=>({...old,...rate,source:l.url}));
        }}>Review {rate.currency} {rate.amount}</button>}
        <button type="button" className={actionButtonClass("secondary")} onClick={()=>change("source",l.url)}>Use as source</button>
        {!row.booking&&<button type="button" className={actionButtonClass("secondary")} onClick={()=>change("booking",l.url)}>Use as booking link</button>}
      </div>})}
    </div>}
    {row.amount===null&&<div className="grid grid-cols-[1fr_6rem] gap-2">
      <label>Fee per person · 0 if free<input className={field} inputMode="decimal" value={draft.amount} placeholder="Pending" onChange={e=>change("amount",e.target.value.replace(",","."))}/></label>
      <label>Currency<input className={field} value={draft.currency} maxLength={3} onChange={e=>change("currency",e.target.value.toUpperCase())}/></label>
    </div>}
    {!row.booking&&<label className="block">Official group booking link (optional)<input type="url" className={field} placeholder="https://" value={draft.booking} onChange={e=>change("booking",e.target.value)}/></label>}
    <label className="block">Price source (optional)<input type="url" className={field} placeholder="https://" value={draft.source} onChange={e=>change("source",e.target.value)}/></label>
    {(!valid&&(draft.amount||draft.booking||draft.source))&&<p role="alert">Check the location, amount, currency and public HTTPS links.</p>}
    <label className="block"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> I checked the official source and verified these details for the group and travel dates.</label>
    <button type="button" disabled={!valid||!checked||busy} className={actionButtonClass("confirm")} onClick={()=>void submit("approve")}>
      Approve &amp; save to catalogue
    </button>
    {error&&<p role="alert" className="text-red-800">{error}</p>}
  </fieldset>;
}
export default function EntranceFeeTable({list,tourId,tourVersion,onSaved}:Props){
  const [open,setOpen]=useState<number|null>(null);
  const [saved,setSaved]=useState("");
  const [findings,setFindings]=useState<FindingsByKey>({});
  const [progress,setProgress]=useState("");
  const [notice,setNotice]=useState("");
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>{active.current?.abort();},[]);
  const queue=researchQueue(list,findings);
  const estimate=projectedFees(list,findings);
  const total=feeTotal(list);
  async function research(){
    if(active.current||!queue.length||open!==null)return;
    const controller=new AbortController();
    active.current=controller;
    setNotice("");setSaved("");
    try{
      for(let i=0;i<queue.length;i+=researchBatchSize){
        if(controller.signal.aborted)return;
        const visits=queue.slice(i,i+researchBatchSize);
        setProgress("Researching "+(i+1)+"–"+(i+visits.length)+" of "+queue.length);
        const response=await fetch("/api/admin/epoch-ai/entrance-fees",{
          method:"POST",cache:"no-store",signal:controller.signal,headers:{"Content-Type":"application/json"},
          body:JSON.stringify({action:"research",tourId,tourVersion,visits}),
        });
        const data=await response.json();
        if(!response.ok)throw Error(data.error||"Search unavailable. Try later.");
        if(controller.signal.aborted)return;
        const batch:FeeFinding[]=data.findings;
        if(!Array.isArray(batch)||batch.some((f,j)=>!visits[j]||f.key!==visitKey(visits[j])))
          throw Error("Search results did not match this list. Refresh the review.");
        setFindings(old=>({...old,...Object.fromEntries(batch.map(f=>[f.key,f]))}));
        if(data.stopped||batch.length!==visits.length)throw Error("Search paused. Completed results are kept. Continue later.");
      }
    }catch(error){
      setNotice(controller.signal.aborted?"Stopped. Completed results are kept.":error instanceof Error?error.message:"Search unavailable.");
    }finally{active.current=null;setProgress("");}
  }
  return <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
    {(progress||queue.length>0)&&<div className="space-y-1 border-b p-3">
      {progress?<div className="flex items-center gap-3">
        <span role="status" className="text-sm">{progress}</span>
        <button type="button" className={actionButtonClass("secondary")} onClick={()=>active.current?.abort()}>Stop</button>
      </div>:<>
        <button type="button" disabled={open!==null} className={actionButtonClass("review")} onClick={()=>void research()}>
          {Object.keys(findings).length?"Continue research":"Research fees & booking links"} ({queue.length})
        </button>
        <details className="text-xs text-slate-700">
          <summary className="cursor-pointer">Up to {queue.length} paid Brave {queue.length===1?"search":"searches"}. Check public names before searching.</summary>
          <p className="py-1">Brave receives these places and the travel year when available.</p>
          <ul>{queue.map(v=><li key={visitKey(v)}>{v.name} · {v.city}, {v.country}</li>)}</ul>
        </details>
      </>}
    </div>}
    {notice&&<p role="alert" className="p-2 text-xs text-amber-900">{notice}</p>}
    {Object.keys(findings).length>0&&<p role="status" className="p-2 text-xs text-slate-800">Estimates use search excerpts. Verify official group terms before approval. Pending fees are excluded.</p>}
    <table aria-label="Entrance fees per person" className="w-full text-left text-sm">
      <thead className="bg-slate-100 text-slate-900"><tr><th className="p-2">Day</th><th>Attraction</th><th className="p-2 text-right">Fee</th></tr></thead>
      <tbody>{list.rows.map((r,i)=>{
        const finding=findings[visitKey(r)];
        const provisional=r.amount===null&&finding?.price&&estimate;
        return <Fragment key={r.day+"-"+visitKey(r)+":"+r.version}>
        <tr className="border-t border-slate-200">
          <td className="p-2 align-top">{r.day}</td>
          <td className="py-2 break-words">{r.name}{" "}
            {r.booking&&<a aria-label={"Book online for "+r.name} className={external} href={r.booking} target="_blank" rel="noopener noreferrer">Book online</a>}
            {!r.booking&&finding?.booking&&<a className={external} target="_blank" rel="noopener noreferrer" href={finding.booking}>Check booking page</a>}
            {(!r.booking||r.amount===null)&&<button type="button" disabled={!!progress} className={"ml-1 "+actionButtonClass(finding?"attention":"review")}
              aria-label={"Review "+r.name} aria-expanded={open===i} onClick={()=>{setOpen(open===i?null:i);setSaved("");}}>{open===i?"Close":"Review"}</button>}
          </td>
          <td className="whitespace-nowrap p-2 text-right tabular-nums">
            {provisional?<a className="block text-amber-900 underline" target="_blank" rel="noopener noreferrer" href={finding.price?.source}>
              {feeLabel(estimate.rows[i])}<span className="block text-xs">Estimate</span>
            </a>:feeLabel(r)}
            {r.amount===null&&finding?.issue&&<span className="block text-xs text-amber-900">{finding.issue==="conflict"?"Conflicting rates":"Search failed"}</span>}
          </td>
        </tr>
        {open===i&&<tr><td colSpan={3} className="bg-slate-50">
          <Review row={r} finding={finding} tourId={tourId} tourVersion={tourVersion} onSaved={(before,after)=>{
            onSaved(before,after);setOpen(null);setSaved(after.name+" saved to Attractions & Entrance Fees.");
          }}/>
        </td></tr>}
      </Fragment>;})}</tbody>
      <tfoot className="border-t bg-[#001F3F] font-semibold text-white">
        {estimate&&<tr className="bg-amber-50 text-amber-950"><th colSpan={2} className="p-2">Estimated {estimate.total.label.toLowerCase()}</th>
          <td className="p-2 text-right tabular-nums">{estimate.total.value}</td></tr>}
        <tr><th colSpan={2} className="p-2">{estimate?"Catalogue · ":""}{total.label}</th><td className="p-2 text-right tabular-nums">{total.value}</td></tr>
      </tfoot>
    </table>
    {saved&&<p role="status" className="p-2 text-xs text-green-900">{saved}</p>}
  </div>;
}
