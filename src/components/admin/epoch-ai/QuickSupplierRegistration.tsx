"use client";

import {useState} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {actionButtonClass as button} from "@/components/shared/button/actionButtonStyles";
import {
  builtIn,defaultService,keyOf,purposes,purposeKeys,validCategory,registration,serviceKeys,serviceTypes,suggest,typeKeys,
  type Match,type Registration,
} from "@/lib/epoch-ai/supplierRegistration";

type Props={
  seed?:{name:string;city:string;service:string};
  hotelOnly?:boolean;
  onChoose?:(supplier:Match)=>void;
};
type Review={draft:Registration;token:string;expires:number};
const input="mt-1 block w-full rounded-md border border-slate-300 bg-white p-2 text-sm text-slate-950 focus:outline-blue-700";
const clean=(s="")=>s.replace(/\s+/g," ").trim();
function initialDraft({seed,hotelOnly}:Props):Registration {
  const service=clean(seed?.service);
  const type=hotelOnly?"HOTEL":suggest(service).type;
  const hint=suggest(service);
  return {category:hotelOnly?"":hint.category,categoryId:"",purpose:hotelOnly?"OPERATIONS":hint.purpose||"OPERATIONS",
    name:clean(seed?.name),type,city:clean(seed?.city),country:"",
    services:[{name:service,type:defaultService[type]}],source:seed?"IMPORT":"MANUAL"};
}

export default function QuickSupplierRegistration(props:Props){
  const router=useRouter();
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [draft,setDraft]=useState(()=>initialDraft(props));
  const [review,setReview]=useState<Review>();
  const [matches,setMatches]=useState<Match[]>([]);
  const [saved,setSaved]=useState<Match>();
  const [error,setError]=useState("");
  const [categories,setCategories]=useState<{id:string;name:string}[]>([]);
  const [approveCategory,setApproveCategory]=useState(false);
  const hint=suggest(draft.services[0].name);
  const creating=Boolean(review?.draft.category&&!review.draft.categoryId);
  async function toggle(){
    if(open){setOpen(false);return;}
    setBusy(true);setSaved(undefined);setError("");setReview(undefined);setMatches([]);setApproveCategory(false);
    try{
      const response=await fetch("/api/admin/epoch-ai/supplier-registration",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"categories"}),cache:"no-store",
      });
      if(!response.ok)throw Error();
      const {categories:list}=await response.json() as {categories:{id:string;name:string}[]};
      const initial=initialDraft(props);
      const existing=list.find(c=>keyOf(c.name)===keyOf(initial.category));
      setCategories(list);
      setDraft(existing?{...initial,category:existing.name,categoryId:existing.id}:initial);
      setOpen(true);
    }catch{setError("Could not load categories. Reopen registration to retry.");}
    finally{setBusy(false);}
  }
  function change(patch:Partial<Registration>){
    setApproveCategory(false);
    setDraft({...draft,...patch,...(patch.type&&patch.type!=="OTHER"?{category:"",categoryId:""}:{})});
    setReview(undefined);setError("");setMatches([]);
  }
  function editService(index:number,value:Partial<Registration["services"][number]>){
    change({services:draft.services.map((s,i)=>i===index?{...s,...value}:s)});
  }
  async function submit(approved?:Review){
    if(busy)return;
    setBusy(true);setError("");setMatches([]);setReview(undefined);
    try{
      if(!approved)setApproveCategory(false);
      if(draft.category && !validCategory(draft.category))throw Error("Use the standard supplier type or choose a distinct category name.");
      const parsed=registration.safeParse(draft);
      if(!parsed.success)throw Error("Check the name (up to 180 characters), location (100) and distinct service names (180 each).");
      const body=approved?{action:"approve",approval:"REGISTER_INACTIVE_SUPPLIER",approveCategory:creating&&approveCategory,...approved}:
        {action:"review",draft:parsed.data};
      const response=await fetch("/api/admin/epoch-ai/supplier-registration",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store",
      });
      const result=await response.json();
      if(result.matches?.length){setMatches(result.matches);return;}
      if(!response.ok)throw Error(result.error||result.message||"Check CRM before retrying.");
      if(!approved && result.token){setReview(result);return;}
      if(!result.supplier?.id)throw Error("Check CRM before retrying.");
      setSaved(result.supplier);setOpen(false);
      props.onChoose?.(result.supplier);
      router.refresh();
    }catch(e){
      setError(e instanceof Error?e.message:"Check CRM before retrying.");
    }finally{setBusy(false);}
  }
  return <section className="space-y-3 text-sm text-slate-900">
    <button type="button" className={button(open?"secondary":"review")} disabled={busy} aria-expanded={open}
      onClick={()=>void toggle()}>
      {open?"Cancel registration":props.seed?"Register missing supplier":"Quick supplier registration"}
    </button>
    {!open && error && <p role="alert" className="text-red-800">{error}</p>}
    {saved && <p role="status" className="text-green-800">Saved inactive.{" "}
      <Link className="underline" href={"/admin/suppliers/"+encodeURIComponent(saved.id)}>Review {saved.name}</Link></p>}
    {open && <fieldset disabled={busy} className="min-w-0 space-y-4 rounded-xl border border-slate-300 bg-white p-4">
      <legend className="px-2 font-semibold">New supplier and services</legend>
      <p>{props.seed?"Check the extracted name and service. Remove group dates, rates and personal details. ":""}
        Registration leaves the supplier and services inactive. You can add contacts, rates and contracts later.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Supplier name<input className={input} value={draft.name} maxLength={180}
          onChange={e=>change({name:e.target.value})}/></label>
        <label>Supplier type<select className={input} disabled={props.hotelOnly} value={draft.type}
          onChange={e=>{
            const type=e.target.value as Registration["type"];
            change({type,services:draft.services.map((s,i)=>i===0&&s.type===defaultService[draft.type]?
              {...s,type:defaultService[type]}:s)});
          }}>{typeKeys.map(t=><option key={t} value={t}>{builtIn[t]}</option>)}</select></label>
        <label>Used for<select className={input} value={draft.purpose}
          onChange={e=>change({purpose:e.target.value as Registration["purpose"]})}>
          {purposeKeys.map(p=><option key={p} value={p}>{purposes[p]}</option>)}
        </select></label>
        {draft.type==="OTHER"&&<label>Existing category<select className={input} value={draft.categoryId}
          onChange={e=>change({categoryId:e.target.value,category:categories.find(c=>c.id===e.target.value)?.name??""})}>
          <option value="">Other or propose a new category</option>
          {categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>}
        {draft.type==="OTHER"&&!draft.categoryId&&<label>New category (optional)
          <input className={input} value={draft.category} maxLength={80} placeholder="e.g. Audio equipment"
            onChange={e=>change({category:e.target.value})}/></label>}
        <label>City (optional)<input className={input} maxLength={100} value={draft.city} onChange={e=>change({city:e.target.value})}/></label>
        <label>Country (optional)<input className={input} maxLength={100} value={draft.country} onChange={e=>change({country:e.target.value})}/></label>
      </div>
      {draft.services.map((s,i)=><div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <label>Service {i+1}<input className={input} maxLength={180} value={s.name} placeholder="e.g. Audio headset rental"
          onChange={e=>editService(i,{name:e.target.value})}/></label>
        <label>Service type<select className={input} value={s.type}
          onChange={e=>editService(i,{type:e.target.value as typeof s.type})}>
          {serviceKeys.map(t=><option key={t} value={t}>{serviceTypes[t]}</option>)}</select></label>
        {draft.services.length>1&&<button type="button" className={button("secondary")} aria-label={"Remove service "+(i+1)}
          onClick={()=>change({services:draft.services.filter((_,j)=>i!==j)})}>Remove</button>}
      </div>)}
      {!props.hotelOnly && hint.type!=="OTHER" && hint.type!==draft.type &&
        <button type="button" className={button("attention")}
          onClick={()=>change({type:hint.type,services:draft.services.map((s,i)=>i===0&&s.type==="OTHER"?
            {...s,type:defaultService[hint.type]}:s)})}>Use suggested type · {builtIn[hint.type]}</button>}
      {!props.hotelOnly && hint.category && !draft.category && <button type="button" className={button("attention")}
        onClick={()=>change({type:"OTHER",category:hint.category,categoryId:"",purpose:hint.purpose||draft.purpose})}>
        Suggestion · {hint.category} · {hint.purpose&&purposes[hint.purpose]}</button>}
      {draft.type==="OTHER"&&<p>Custom categories use the Other supplier type. The review reuses matching categories.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={draft.services.length>=20} className={button("secondary")}
          onClick={()=>change({services:[...draft.services,{type:"OTHER",name:""}]})}>Add service</button>
        <button type="button" className={button("review")} onClick={()=>void submit()}>Check duplicates and review</button>
      </div>
      {busy&&<p role="status">Checking registration…</p>}
      {error&&<p role="alert" className="text-red-800">{error}</p>}
      {matches.length>0&&<div role="alert" className="space-y-2 rounded-lg bg-amber-50 p-3">
        <p>Possible duplicate. Review the existing record or clarify the location.</p>
        {matches.map(m=><div key={m.id} className="flex flex-wrap items-center gap-3">
          <Link href={"/admin/suppliers/"+encodeURIComponent(m.id)} target="_blank" rel="noopener" className="text-blue-800 underline">
            {[m.name,builtIn[m.type],m.city,m.country,m.status].filter(Boolean).join(" · ")}</Link>
          {props.onChoose && (!props.hotelOnly||m.type==="HOTEL") &&
            <button type="button" className={button("review")} onClick={()=>props.onChoose?.(m)}>Use existing supplier</button>}
        </div>)}
      </div>}
      {review&&<div className="space-y-2 rounded-lg border border-green-300 bg-green-50 p-3">
        <p className="font-semibold">{[review.draft.name,builtIn[review.draft.type],review.draft.city,review.draft.country].filter(Boolean).join(" · ")}</p>
        <p>{purposes[review.draft.purpose]}{review.draft.category?" · "+review.draft.category:""}</p>
        {creating&&<label className="block font-semibold text-amber-900">
          <input type="checkbox" checked={approveCategory} onChange={e=>setApproveCategory(e.target.checked)}/>{" "}
          I approve adding “{review.draft.category}” to the shared category list.
        </label>}
        <ul className="list-inside list-disc">{review.draft.services.map(s=><li key={s.name}>{s.name} · {serviceTypes[s.type]}</li>)}</ul>
        <p>Save as inactive for verification. Commercial terms require separate approval.</p>
        <button type="button" className={button("confirm")} disabled={creating&&!approveCategory} onClick={()=>void submit(review)}>Approve and register inactive supplier</button>
      </div>}
    </fieldset>}
  </section>;
}
