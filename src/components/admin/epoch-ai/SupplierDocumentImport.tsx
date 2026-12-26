"use client";

import QuickSupplierRegistration from "./QuickSupplierRegistration";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { actionButtonClass as button } from "@/components/shared/button/actionButtonStyles";
import {checkOfferFiles,extensions,MB} from "@/lib/epoch-ai/offerFiles";
import {post} from "./offerUpload";
import {
  dates, differences, empty, fields, hotelOnly, kinds, labels, scheduleRows, validateImport, warnings,
  type Draft, type Field, type ImportStay, type Prior, type SupplierChoice,
} from "@/lib/epoch-ai/supplierDocumentImport";

type Props={ supplierId?:string; scope?:ImportStay };
type Choice=Pick<Prior,"key"|"title">;
type History={supplier:SupplierChoice;records:Choice[]};
const input="mt-1 block w-full rounded-md border border-slate-300 bg-white p-2 text-sm font-normal text-slate-950";
const compact:Field[]=["supplierName","city","subject","received","service","start","end","currency","reference"];
const commercial:Field[]=["rates","taxes","payment","cancellation","validity","other"];
const title=(s:SupplierChoice)=>[s.name,s.type.replaceAll("_"," "),s.city,s.country,s.status].filter(Boolean).join(" · ");
type Receipt={sources:string[];fingerprint:string};
type Analysis=Receipt & {draft:Draft;clipped:boolean;issues:string[]};
export default function SupplierDocumentImport({supplierId,scope}:Props){
  const router=useRouter();
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const [saved,setSaved]=useState("");
  const [savedId,setSavedId]=useState("");
  const [receipt,setReceipt]=useState<Receipt|null>(null);
  const [issues,setIssues]=useState<string[]>([]);
  const [files,setFiles]=useState<File[]>([]);

  const [body,setBody]=useState("");
  const [draft,setDraft]=useState<Draft|null>(null);
  const [clipped,setClipped]=useState(false);
  const [q,setQ]=useState("");
  const [matches,setMatches]=useState<SupplierChoice[]>([]);
  const [selected,setSelected]=useState<History|null>(null);
  const [prior,setPrior]=useState<Prior>();
  const [checked,setChecked]=useState(false);
  const supplier=selected?.supplier;
  const hotel=supplier?.type==="HOTEL";
  const problem=draft && supplier?validateImport(draft,hotel,scope??null,prior):"Choose a CRM supplier.";
  const changes=draft && prior?differences(draft,prior):[];
  const flags=draft && supplier?warnings(draft,supplier,new Date().toISOString().slice(0,10)):[];
  async function run(message:string,fn:()=>Promise<void>){
    setBusy(message);setError("");setChecked(false);
    try{await fn();}catch(e){setError(e instanceof Error?e.message:"Please try again.");}
    finally{setBusy("");}
  }
  async function choose(value:string){
    setPrior(undefined);setSelected(null);
    if(value)setSelected(await post<History>("history",{supplierId:value}));
  }
  async function search(name:string,sender=""){
    await choose("");
    setMatches([]);
    const result=await post<{suppliers:SupplierChoice[]}>("search",{q:name,sender,hotel:scope?"1":"0"});
    setMatches(result.suppliers);
  }
  async function prepare(ai:boolean){
    const error=checkOfferFiles(files);
    if(error)throw new Error(error);
    if(!supplierId){setSelected(null);setPrior(undefined);}
    const result:Analysis=ai?await post<Analysis>("analyze",{body,confirmation:"ANALYZE_SOURCE"},files):
      {...await post<Receipt>("inspect",{body,confirmation:"INSPECT_ONLY"},files),issues:[],draft:{...empty,kind:"",payments:[],supplierName:supplierId?supplier?.name||"":"",city:supplierId?supplier?.city||"":"",start:scope?.stay[1]||"",end:scope?.stay[2]||""} as Draft,clipped:false};
    setReceipt({sources:result.sources,fingerprint:result.fingerprint});setIssues(result.issues);
    setDraft(result.draft);setClipped(result.clipped);
    if(!supplierId){
      setQ(result.draft.supplierName);
      await search(result.draft.supplierName,result.draft.sender);
    }else if(!selected)await choose(supplierId);
  }
  function edit(patch:Partial<Draft>){
    if(draft)setDraft({...draft,...patch});
    setChecked(false);setError("");
  }
  function field(key:Field){
    if(!draft)return null;
    const props={className:input,value:draft[key],maxLength:2000,onChange:(e:{target:{value:string}})=>edit({[key]:key==="currency"?e.target.value.toUpperCase():e.target.value})};
    return <label key={key} className="block font-medium">{labels[key]}{commercial.includes(key) || hotelOnly.some(h=>h===key)?
      <textarea {...props} rows={key==="rates"?3:2}/>:<input {...props} type={dates.includes(key)?"date":"text"}/>}</label>;
  }
  async function save(){
    if(!checked||!draft||!supplier||problem||!receipt)return;
    const result=await post<{contractId?:string;payments:number}>("save",{
      body,fingerprint:receipt.fingerprint,draft:JSON.stringify(draft),supplierId:supplier.id,reviewedSupplier:JSON.stringify(supplier),
      prior:prior?.key||"",stamp:prior?.stamp||"",...(scope?{scope:JSON.stringify(scope)}:{}),
      confirmation:"SAVE_REVIEWED_SUPPLIER_DOCUMENT",
    },files);
    setSavedId(supplier.id);
    setSaved(result.contractId?"Draft contract saved with "+result.payments+" scheduled payments.":"Offer saved for "+supplier.name+".");
    setFiles([]);setReceipt(null);setIssues([]);setBody("");setDraft(null);setPrior(undefined);setSelected(null);setMatches([]);setOpen(false);
    router.refresh();
  }
  return <section className="space-y-3 text-sm text-slate-900">
    <button type="button" className={button(open?"secondary":"review")} aria-expanded={open} disabled={!!busy}
      onClick={()=>{setOpen(!open);setChecked(false);setSaved("");if(!open && supplierId && !selected)void run("Loading supplier",()=>choose(supplierId));}}>
      {open?"Hide import":"Import Supplier Offer or Contract"}</button>
    {saved && <p role="status" className="text-green-800">{saved} No rates activated or payments made.{" "}
      <Link className="underline" href={"/admin/suppliers/"+savedId+"#supplier-workspace"}>View supplier</Link></p>}
    {open && <fieldset disabled={!!busy} className="min-w-0 space-y-4 rounded-xl border bg-white p-4">
      {scope && <p className="font-semibold">Hotel stay · {scope.stay.join(" · ")}</p>}
      {!draft?<div className="space-y-3">
        <div className="space-y-3 rounded-xl border border-indigo-200 bg-gradient-to-r from-indigo-50 to-sky-50 p-4">
          <h3 className="font-bold text-indigo-950">One supplier · One offer</h3>
          <label className="block font-medium">Paste the supplier’s email
            <textarea className={input} placeholder="Paste rates, inclusions and the original message here…" rows={5} maxLength={32000} value={body} onChange={e=>setBody(e.target.value)}/></label>
          <label className="block font-medium">Add contracts, rates and conditions
            <input className={input+" file:mr-3 file:rounded-md file:bg-blue-700 file:px-3 file:py-2 file:text-white"} type="file" multiple accept={extensions} onChange={e=>{
              const next=[...files,...Array.from(e.currentTarget.files??[])];
              e.currentTarget.value="";
              const message=checkOfferFiles(next);
              setError(message);if(!message)setFiles(next);
            }}/></label>
          <p>PDF, DOCX, XLSX, plain-text EML or ZIP · Up to 10 documents, 20 MB each and 50 MB total after opening ZIPs. For formatted emails, paste the text and attach files separately.</p>
          {files.map((f,i)=><div key={f.name} className="flex items-center justify-between gap-2 rounded-lg bg-white p-2">
            <span className="break-all">{f.name} · {(f.size/MB).toFixed(2)} MB</span>
            <button type="button" className={button("secondary")} onClick={()=>{setFiles(files.filter((_,j)=>j!==i));setError("");}}>Remove</button></div>)}
          <p className="text-xs text-slate-700">Large uploads use encrypted temporary private storage. Review manually checks the files without sending them to AI. Analysis sends the email and document contents, including ZIP members, to OpenAI and may incur charges. Remove unrelated personal and bank details first.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button disabled={!files.length && !body.trim()} type="button" className={button("review")} onClick={()=>void run("Analyzing",()=>prepare(true))}>Analyze with Epoch AI</button>
          <button disabled={!files.length && !body.trim()} type="button" className={button("secondary")} onClick={()=>void run("Preparing",()=>prepare(false))}>Review manually</button>
        </div>
      </div>:<>
        <div className="flex flex-wrap items-center justify-between gap-2"><strong>Review · {receipt?.sources.length||0} documents{body.trim()?" + email":""}</strong>
          <button type="button" className={button("secondary")} onClick={()=>{setDraft(null);setChecked(false);setError("");}}>Change source and reset draft</button></div>
        {body && <details><summary className="cursor-pointer">Original email</summary><p className="whitespace-pre-wrap break-words">{body}</p></details>}
        <div className="rounded-lg border border-sky-200 bg-sky-50 p-3">
          <strong>Source documents</strong>
          {body.trim()&&<p>E · Pasted email</p>}
          {receipt?.sources.map((name,i)=><p key={name} className="break-all">S{i+1} · {name}</p>)}
          {!!files.length&&<p className="mt-1 text-xs">After approval, multiple files are kept together in a private ZIP. Uploaded ZIPs are rebuilt from checked documents.</p>}
          <p className="text-xs">Check dates, currency, rate units and source references. Review alternative terms before saving.</p>
        </div>
        {issues.map(note=><p key={note} role="alert" className="rounded-lg bg-amber-50 p-2 text-amber-950">{note}</p>)}
        {scope&&!draft.doubleTwin&&!draft.single&&!draft.rates&&<p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">No room price identified. If this is a conditions sheet, add the pricing email before recording a hotel offer.</p>}
        {clipped && <p role="alert" className="text-amber-900">Some document text exceeded the analysis limit. Check the rest in the original.</p>}
        {!supplierId && <div className="space-y-2">
          <label className="block font-medium">Find the supplier in CRM<input className={input} value={q} onChange={e=>{setQ(e.target.value);setChecked(false);setMatches([]);setSelected(null);setPrior(undefined);}}/></label>
          <button type="button" className={button("review")} onClick={()=>void run("Searching",()=>search(q))}>Search</button>
          <label className="block font-medium">Confirm the CRM match<select className={input} value={supplier?.id||""} onChange={e=>void run("Loading records",()=>choose(e.target.value))}>
            <option value="">{matches.length?"Choose a supplier":"No matches. Search by name or city."}</option>
            {matches.map(s=><option key={s.id} value={s.id}>{title(s)}</option>)}
          </select></label>
          {matches.length===50 && <p>First 50 results. Narrow your search.</p>}
          {!supplier && <QuickSupplierRegistration
            key={JSON.stringify([draft.supplierName,draft.city,draft.service])}
            seed={{name:draft.supplierName,city:draft.city,service:draft.service}}
            hotelOnly={!!scope}
            onChoose={item=>void run("Loading supplier",async()=>{
              setMatches(current=>[item,...current.filter(s=>s.id!==item.id)]);
              await choose(item.id);
            })}
          />}
          <Link href="/admin/suppliers/new" target="_blank" rel="noopener" className="text-blue-800 underline">Add a missing supplier in a new tab</Link>
        </div>}
      </>}
      {supplierId && !supplier && <button type="button" className={button("secondary")} onClick={()=>void run("Loading",()=>choose(supplierId))}>Load supplier</button>}
      {supplier && selected && <div className="space-y-2 rounded-md bg-slate-50 p-3">
        <Link href={"/admin/suppliers/"+supplier.id} target="_blank" rel="noopener" className="font-semibold text-blue-900 underline">{title(supplier)}</Link>
        {selected.records.length?<label className="block">Recent offers and contracts · select to view or compare
          <select className={input} value={prior?.key||""} onChange={e=>{const key=e.target.value;setPrior(undefined);
            void run("Loading source",async()=>{if(key)setPrior(await post<Prior>("previous",{supplierId:supplier.id,prior:key}));});}}>
            <option value="">No earlier record selected</option>{selected.records.map(r=><option key={r.key} value={r.key}>{r.title}</option>)}
          </select></label>:<p>No earlier records found.</p>}
        {prior && <details open={!draft}><summary className="cursor-pointer font-medium">{prior.title} · Original details</summary>
          {prior.file && <a className="text-blue-800 underline" href={prior.file}>{prior.source||"Download file"}</a>}
          {fields.map(k=>prior.terms[k] && <p className="whitespace-pre-wrap break-words" key={k}><b>{labels[k]} </b>{prior.terms[k]}</p>)}
          {prior.payments?.map((p,i)=><p key={i}>{p.kind} · {p.date} · {p.amount||p.percent && p.percent+"%"} {p.wording}</p>)}
          <p className="whitespace-pre-wrap break-words">{prior.body}</p>
        </details>}
      </div>}
      {draft && <div className="space-y-4">
        <div className="grid gap-2 md:grid-cols-2">
          <label className="font-medium">Document type<select className={input} value={draft.kind} onChange={e=>edit({kind:e.target.value as Draft["kind"]})}>
            <option value="">Choose type</option>{kinds.map(k=><option key={k}>{k}</option>)}</select></label>
          {compact.map(field)}
        </div>
        <div className="grid gap-2 md:grid-cols-2">{commercial.map(field)}</div>
        {(hotel||hotelOnly.some(k=>draft[k])) && <details open><summary className="cursor-pointer font-semibold">Hotel conditions</summary>
          <div className="grid gap-2 md:grid-cols-2">{hotelOnly.map(field)}</div></details>}
        <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-4">{(["validFrom","validTo","cancellationDate","releaseDate"] as Field[]).map(field)}</div>
        <details><summary className="cursor-pointer font-medium">Email details</summary>{field("sender")}{field("messageId")}</details>
        <div className="space-y-2">
          <strong>Payments and deposits</strong>
          {draft.payments.map((p,i)=>{
            const update=(key:string,v:string)=>edit({payments:draft.payments.map((line,j)=>j===i?{...line,[key]:v}:line)});
            return <div key={i} className="grid items-end gap-2 rounded-md bg-slate-50 p-2 md:grid-cols-4">
              <label>Payment<select className={input} value={p.kind} onChange={e=>update("kind",e.target.value)}>
                {["DEPOSIT","INSTALLMENT","FINAL_BALANCE","OTHER"].map(k=><option key={k}>{k}</option>)}</select></label>
              <label>Due date<input type="date" className={input} value={p.date} onChange={e=>update("date",e.target.value)}/></label>
              <label>Amount<input className={input} inputMode="decimal" value={p.amount} onChange={e=>update("amount",e.target.value)}/></label>
              <label>Or percent<input className={input} inputMode="decimal" value={p.percent} onChange={e=>update("percent",e.target.value)}/></label>
              <label className="md:col-span-3">Original terms<input className={input} value={p.wording} maxLength={500} onChange={e=>update("wording",e.target.value)}/></label>
              <button type="button" className={button("secondary")} onClick={()=>edit({payments:draft.payments.filter((_,j)=>j!==i)})}>Remove row</button>
            </div>;
          })}
          <button type="button" className={button("secondary")} disabled={draft.payments.length>=40} onClick={()=>edit({payments:[...draft.payments,{kind:"DEPOSIT",date:"",amount:"",percent:"",wording:""}]})}>Add payment</button>
        </div>
        {draft.kind==="AMENDMENT" && <p className="text-amber-900">This creates a separate draft version. Check all terms carried forward from the original before activating it.</p>}
        {prior && <div className="overflow-auto"><strong>Changes from {prior.title}</strong>
          {changes.length?<table className="w-full table-fixed text-left"><thead><tr><th>Term</th><th>Earlier</th><th>Incoming</th></tr></thead>
            <tbody>{changes.map(c=><tr className="border-t align-top [overflow-wrap:anywhere]" key={c.label}><th>{c.label}</th><td>{c.before||"Missing"}</td><td>{c.after||"Missing"}</td></tr>)}</tbody></table>:
            <p>No differences in the compared fields. Check both originals.</p>}</div>}
        {!prior && draft.kind==="CONTRACT" && <p className="text-amber-900">No comparison selected. Choose an earlier offer above if available.</p>}
        {flags.map((v,i)=><p className="text-amber-900" key={i}>{v}</p>)}
        {problem && <p className="font-medium text-amber-900">{problem}</p>}
        {supplier && <><p>{draft.kind==="OFFER"?"Save the offer for review.":"Save a draft with "+scheduleRows(draft).length+" dated payments and a 14-day warning setting."} Rates and cancellation dates stay in the evidence. No acceptance, booking, email or payment.</p>
          <label className="block font-medium"><input type="checkbox" disabled={!!problem} checked={checked} onChange={e=>setChecked(e.target.checked)}/> I checked all original sources, resolved missing or conflicting terms and verified the supplier and rates for {supplier.name}.</label>
          <button type="button" className={button("confirm")} disabled={!checked||!!problem} onClick={()=>void run("Saving",save)}>Approve and save {draft.kind==="OFFER"?"offer":"draft"}</button></>}
      </div>}
      {busy && <p role="status">{busy}…</p>}
      {error && <p role="alert" className="text-red-800">{error}</p>}
    </fieldset>}
  </section>;
}
