"use client";

import { Fragment, useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { draftRate, cents, feeLabel, feeTotal, publicUrl, visitKey, type FeeLead, type FeeList, type FeeRow } from "@/lib/epoch-ai/entranceFees";

type Props={list:FeeList;tourId:string;tourVersion:string;onSaved:(original:FeeRow,saved:FeeRow)=>void};
const field="block mt-1 w-full rounded-md border border-slate-300 bg-white p-2 text-sm font-normal";
const external="text-blue-800 underline underline-offset-2 focus-visible:outline-2";
function Review({row,tourId,tourVersion,onSaved}:Omit<Props,"list">&{row:FeeRow}) {
  const [draft,setDraft]=useState({city:row.city,country:row.country,amount:"",currency:row.currency,booking:"",source:""});
  const [busy,setBusy]=useState(false);
  const [checked,setChecked]=useState(false);
  const [error,setError]=useState("");
  const [leads,setLeads]=useState<FeeLead[]|null>(null);
  const existing=row.state==="existing";
  function change(key:keyof typeof draft,value:string){
    setDraft(old=>({...old,[key]:value}));setChecked(false);setError("");
    if(key==="city"||key==="country"){
      setLeads(null);
      setDraft(old=>({...old,booking:"",source:"",amount:""}));
    }
  }
  async function submit(action:"search"|"approve"){
    if(busy || (action==="approve"&&!checked))return;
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
      if(action==="search")setLeads(body.leads);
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
    <button type="button" className={actionButtonClass("review")} onClick={()=>void submit("search")}>Find price &amp; booking page</button>
    <p>One Brave search shares the attraction, city and country. Use public names only. Charges may apply.</p>
    {leads && <div className="space-y-2">
      <p>{leads.length?"Check the official group terms before approval.":"No results. Enter verified details below."}</p>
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
    <label className="block"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> I verified these details for the group.</label>
    <button type="button" disabled={!valid||!checked||busy} className={actionButtonClass("confirm")} onClick={()=>void submit("approve")}>
      Approve &amp; save to catalogue
    </button>
    {error&&<p role="alert" className="text-red-800">{error}</p>}
  </fieldset>;
}
export default function EntranceFeeTable({list,tourId,tourVersion,onSaved}:Props){
  const [open,setOpen]=useState<number|null>(null);
  const [saved,setSaved]=useState("");
  const total=feeTotal(list);
  return <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
    <table aria-label="Entrance fees per person" className="w-full text-left text-sm">
      <thead className="bg-slate-100 text-slate-900"><tr><th className="p-2">Day</th><th>Attraction</th><th className="p-2 text-right">Fee</th></tr></thead>
      <tbody>{list.rows.map((r,i)=><Fragment key={r.day+"-"+visitKey(r)}>
        <tr className="border-t border-slate-200">
          <td className="p-2 align-top">{r.day}</td>
          <td className="py-2 break-words">{r.name}{" "}
            {r.booking&&<a aria-label={"Book online for "+r.name} className={external} href={r.booking} target="_blank" rel="noopener noreferrer">Book online</a>}
            {(!r.booking||r.amount===null)&&<button type="button" className="ml-1 rounded px-2 py-1 text-xs font-semibold text-blue-800 underline hover:bg-blue-50 focus-visible:outline-2"
              aria-label={"Review "+r.name} aria-expanded={open===i} onClick={()=>{setOpen(open===i?null:i);setSaved("");}}>{open===i?"Close":"Review"}</button>}
          </td>
          <td className="whitespace-nowrap p-2 text-right tabular-nums">{feeLabel(r)}</td>
        </tr>
        {open===i&&<tr><td colSpan={3} className="bg-slate-50">
          <Review row={r} tourId={tourId} tourVersion={tourVersion} onSaved={(before,after)=>{
            onSaved(before,after);setOpen(null);setSaved(after.name+" saved to Attractions & Entrance Fees.");
          }}/>
        </td></tr>}
      </Fragment>)}</tbody>
      <tfoot className="border-t bg-[#001F3F] font-semibold text-white">
        <tr><th colSpan={2} className="p-2">{total.label}</th><td className="p-2 text-right tabular-nums">{total.value}</td></tr>
      </tfoot>
    </table>
    {saved&&<p role="status" className="p-2 text-xs text-green-900">{saved}</p>}
  </div>;
}
