"use client";
import {useState} from "react";
import {actionButtonClass} from "@/components/shared/button/actionButtonStyles";
import {dmcRate,packageTotal,type DmcRate,type DmcContext} from "@/lib/quotes/dmcPackage";

type Props={group:DmcContext;current?:DmcRate;error:string;extraCosts:string[];
  apply:(value:DmcRate)=>void;remove:()=>void};
const field="mt-1 w-full rounded-lg border border-indigo-200 bg-white p-2 text-slate-950";
export default function DmcPackagePanel({group,current,error,extraCosts,apply,remove}:Props){
  const [entry,set]=useState({reference:"",coverage:"",net:"",free:"0",single:"",extra:"0",basis:"PILGRIM"});
  const [checked,confirm]=useState(false);
  const change=(key:string,value:string)=>{confirm(false);set(old=>({...old,[key]:value}));};
  const ready=dmcRate.safeParse({...entry,...group,free:entry.basis==="GROUP"?0:/^\d+$/.test(entry.free)?Number(entry.free):NaN});
  const value=current||ready.data;
  const money=(n:number)=>group.currency+" "+n.toFixed(2);
  return <details className="rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-950" open={current?true:undefined}>
    <summary className="cursor-pointer font-bold">DMC package · {current?"Included in this draft":"Enter a bulk NET rate"}</summary>
    <div className="mt-3 space-y-3">
      <p>{group.paying} paying + {group.complimentary} complimentary · {group.currency} · {group.start} – {group.end}</p>
      <p>Use the supplier tier for this exact group. Only this group size will be quoted. Other pricing tiers stay out of the saved quotation. Review any manual selling prices.</p>
      {current?<div className="rounded-lg bg-white p-3">
        <strong>{current.reference}</strong> · {current.currency} {current.net} {current.basis==="GROUP"?"for the whole group":"per pilgrim, "+current.free+" free"}
        <p>{current.paying} paying + {current.complimentary} complimentary · {current.start} – {current.end}</p>
        <p>Single supplement {current.single} · Additional complimentary charges {current.extra}</p>
        <p className="whitespace-pre-wrap break-words">{current.coverage}</p>
      </div>:<>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>DMC name and offer reference<input className={field} value={entry.reference} maxLength={120} onChange={e=>change("reference",e.target.value)}/></label>
          <label>Supplier pricing<select className={field} value={entry.basis} onChange={e=>change("basis",e.target.value)}>
            <option value="PILGRIM">Per chargeable pilgrim</option><option value="GROUP">One total for the whole group</option>
          </select></label>
          <label>Double/Twin NET · {group.currency}<input className={field} inputMode="decimal" value={entry.net} onChange={e=>change("net",e.target.value)}/></label>
          {entry.basis==="PILGRIM"&&<label>Complimentary places free from DMC<input className={field} inputMode="numeric" value={entry.free} onChange={e=>change("free",e.target.value)}/></label>}
          <label>Single supplement per paying single for the full tour<input className={field} placeholder="0 only if confirmed" inputMode="decimal" value={entry.single} onChange={e=>change("single",e.target.value)}/></label>
          {group.complimentary>0&&<label>Extra charges for complimentary pilgrims in total, e.g. single supplements<input className={field} inputMode="decimal" value={entry.extra} onChange={e=>change("extra",e.target.value)}/></label>}
        </div>
        <label className="block">Included services, exclusions and applicable tier<textarea className={field} rows={3} maxLength={900} value={entry.coverage} onChange={e=>change("coverage",e.target.value)}/></label>
      </>}
      {value&&<p className="rounded-lg bg-white p-3 font-semibold">Group cost {money(packageTotal(value))} · {money(packageTotal(value)/value.paying)} per payer before markup · Single adds {money(Number(value.single))}</p>}
      {error&&<p role="alert" className="rounded bg-amber-100 p-2 text-amber-950">{error}</p>}
      {extraCosts.length>0&&<p className="rounded-lg bg-amber-100 p-3 text-amber-950">Check for double counting with separately priced items · {extraCosts.join(" · ")}</p>}
      {current?<button type="button" className={actionButtonClass("danger")} onClick={remove}>Remove package from draft</button>:<>
        {!ready.success&&<p>Choose a tour and dates, complete the offer and confirm the supplement. Use up to two decimal places. Free places cannot exceed complimentary pilgrims.</p>}
        <label className="block"><input type="checkbox" checked={checked} onChange={e=>confirm(e.target.checked)}/> I verified the tier, currency, free places and inclusions. Separate costs do not overlap.</label>
        <button type="button" className={actionButtonClass("review")} disabled={!ready.success||!checked} onClick={()=>{if(ready.success&&checked)apply(ready.data);}}>Add package to this draft</button>
      </>}
    </div>
  </details>;
}
