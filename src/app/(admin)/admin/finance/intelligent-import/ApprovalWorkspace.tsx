"use client";

import { useEffect, useRef, useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { openSample } from "@/lib/epoch-ai/finance/batchReview";
import { proposal,type Job,type Checks } from "@/lib/epoch-ai/finance/prepareImport";
import {
  keyOf, independent, lifetime, lineOf, reviewResult, receiptSchema, scope, totals,
  type Line, type Receipt, type Ticket
} from "@/lib/epoch-ai/finance/importPlan";

type Entry={job:Job;line?:Line;reason:string;details:string[]};
type Props={jobs:Job[];checks:Map<string,Checks>;company:string;receipts:Receipt[];
  onReceipt:(r:Receipt)=>void;onBack:()=>void;onEdit:(job:Job)=>void};

function download(data:Blob,name:string){
  const url=URL.createObjectURL(data);
  const link=document.createElement("a");link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function receiptDownload(r:Receipt){
  download(new Blob([JSON.stringify(r,null,2)],{type:"application/json"}),"Epoch-internal-plan-"+r.reference.slice(0,12)+".json");
}

export default function ApprovalWorkspace({jobs,checks,company,onBack,onEdit,receipts,onReceipt}:Props){
  const [selected,pick]=useState<string[]>([]);
  const [tickets,setTickets]=useState(new Map<string,Ticket>());
  const [blocks,setBlocks]=useState(new Map<string,string>());
  const [message,tell]=useState("");
  const [busy,setBusy]=useState(false);
  const lock=useRef<AbortController|null>(null);
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus();return ()=>{lock.current?.abort();lock.current=null}},[]);
  useEffect(()=>{
    if(!tickets.size)return;
    const timeout=setTimeout(()=>{setTickets(new Map());tell("Review expired. Check the selected plans again.")},lifetime);
    return ()=>clearTimeout(timeout);
  },[tickets]);
  const rows:Entry[]=jobs.filter(j=>j.saved).map(job=>{
    const d=proposal(job,jobs,checks,company)!;
    const line=lineOf(job,checks.get(job.item.key));
    let reason=blocks.get(job.item.key)??"";
    if(!reason&&d.state!=="reviewable")reason=d.next;
    if(!reason&&!line)reason="Refresh internal checks to verify this draft.";
    if(line){
      if(/novotel/i.test(line.supplierName+" "+line.supplierRecord))reason="Disputed supplier. Review separately.";
      if(jobs.some(j=>j.item.key!==job.item.key&&j.saved&&
        keyOf(j.saved.draft.invoiceNumber??"")===keyOf(line.invoiceNumber)&&
        (checks.get(j.item.key)?.crm?.candidates.some(s=>s.id===line.supplierId)||
         keyOf(j.saved.draft.supplierName??"")===keyOf(line.supplierName))))
        reason="Another draft has this supplier and invoice reference.";
      if(receipts.some(r=>r.items.some(i=>i.sha256===line.sha256||i.bankKey===line.bankKey||
        (i.supplierId===line.supplierId&&keyOf(i.invoiceNumber)===keyOf(line.invoiceNumber)))))
        reason="A previous review receipt in this tab covers this file, reference or bank evidence.";
    }
    return {job,line,reason,details:[...d.reasons.filter(x=>x!==reason),...d.details]};
  });
  const ready=rows.filter(r=>!r.reason&&r.line);
  const remaining=rows.filter(r=>r.reason);
  const chosen=ready.filter(r=>selected.includes(r.job.item.key));
  const lines=chosen.map(r=>r.line!);
  const reviewed=lines.length>0&&lines.every(l=>tickets.has(l.sha256));
  function choose(keys:string[]){
    pick(keys);setTickets(new Map());tell("");
  }
  async function saveCopy(j:Job){
    try{const file=await openSample(j.item);download(file,file.name)}
    catch{setTickets(new Map());tell("Could not verify the original. Select it again before review.")}
  }
  async function submit(){
    if(lock.current||!lines.length||lines.length>5||selected.length!==lines.length)return;
    if(!independent(lines)){tell("Remove competing references or shared bank evidence from this selection.");return}
    const ctrl=new AbortController();lock.current=ctrl;setBusy(true);tell("");
    const timeout=setTimeout(()=>ctrl.abort(),45000);
    try{
      for(const entry of chosen){
        await openSample(entry.job.item);
        ctrl.signal.throwIfAborted();
      }
      const body=reviewed?{scope,company,intent:"approve-plan",confirmed:true,
        items:lines.map(line=>({line,ticket:tickets.get(line.sha256)}))}:{scope,company,intent:"review",items:lines};
      const response=await fetch("/api/admin/epoch-ai/finance/import-plan",{
        method:"POST",headers:{"Content-Type":"application/json"},credentials:"same-origin",cache:"no-store",
        mode:"same-origin",redirect:"error",signal:ctrl.signal,body:JSON.stringify(body)
      });
      if(!response.ok)throw Error(String(response.status));
      const value=await response.json();
      if(ctrl.signal.aborted||ctrl!==lock.current)return;
      if(reviewed){
        const r=receiptSchema.parse(value);
        if(r.company!==company||JSON.stringify(r.items)!==JSON.stringify(lines))throw Error("changed");
        onReceipt(r);choose([]);tell("Plan approved for internal review. No records changed. Save the receipt before leaving.");
      }else{
        const {results}=reviewResult.parse(value);
        if(results.length!==lines.length||results.some((x,i)=>x.sha256!==lines[i].sha256))throw Error("changed");
        const ok=new Map<string,Ticket>(),held=new Map(blocks);
        results.forEach((x,i)=>{if(x.eligible)ok.set(x.sha256,x.ticket);else held.set(chosen[i].job.item.key,x.reason)});
        setBlocks(held);
        if(held.size>blocks.size){
          choose(chosen.filter(r=>!held.has(r.job.item.key)).map(r=>r.job.item.key));
          tell("Some items were held. Review the remaining selection before approving.");
        }else{
          setTickets(ok);tell("Checks passed for this selection. Approval expires in five minutes.");
        }
      }
      heading.current?.focus();
    }catch(error){
      if(ctrl!==lock.current)return;
      setTickets(new Map());
      const code=error instanceof Error?error.message:"";
      tell(code==="409"?"Evidence changed or the review expired. Refresh the checks before continuing.":
        code==="429"?"Review limit reached. Wait before trying again.":
        code==="401"||code==="403"?"Admin access needs verification.":
        "Review could not be verified. Check the original, session and server configuration. No records changed.");
    }finally{clearTimeout(timeout);if(ctrl===lock.current){lock.current=null;setBusy(false)}}
  }
  const card=(e:Entry)=>{
    const {row,key}=e.job.item,d=e.job.saved!.draft;
    return <article key={key} className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex min-w-0 items-start gap-3 font-semibold">
          {!e.reason&&<input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-blue-700"
            aria-label={"Include "+row.path} checked={selected.includes(key)}
            disabled={busy||(!selected.includes(key)&&selected.length>=5)}
            onChange={event=>choose(event.target.checked?[...selected,key]:selected.filter(k=>k!==key))}/>}
          <span className="break-all">{d.supplierName||"Supplier unclear"} · {d.invoiceNumber||"Reference missing"}</span>
        </label>
        <strong className="break-all tabular-nums">{d.currency} {d.invoiceTotal}</strong>
      </div>
      <p className="break-all">{e.job.item.archive&&row.source+" / "}{row.path} · {row.sha256.slice(0,12)}</p>
      {e.reason?<p className="break-words font-medium text-amber-900">{e.reason}</p>:e.line&&<>
        <p className="break-words">Proposed filing · {e.line.invoiceDate.slice(0,7)} · Existing supplier · {e.line.supplierRecord}</p>
        <p className="text-slate-700">Invoice {e.line.invoiceDate} · Possible bank movement {e.line.bankDate} · Payment unverified</p>
      </>}
      <details>
        <summary className="cursor-pointer font-medium text-blue-800">Evidence and original</summary>
        <div className="space-y-1 pt-2">
          {e.details.map((x,i)=><p className="break-words" key={i}>{x}</p>)}
          {d.evidence&&<p className="break-words">Extraction evidence · {d.evidence}</p>}
          <p className="break-all text-xs">SHA-256 · {row.sha256}</p>
          <button type="button" disabled={busy} className={actionButtonClass("secondary")} onClick={()=>void saveCopy(e.job)}>Download checked original</button>
        </div>
      </details>
      <button type="button" disabled={busy} className="font-medium text-blue-800 underline" onClick={()=>onEdit(e.job)}>Inspect or correct draft</button>
    </article>
  };
  return <section className="space-y-4 text-slate-900">
    <button type="button" className={actionButtonClass("secondary")} disabled={busy} onClick={onBack}>Back to documents</button>
    <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm">
      <h2 ref={heading} tabIndex={-1} className="break-words text-xl font-bold text-[#001F3F]">Filing plan · {company}</h2>
      <p>Review up to five final invoices. The proposed action is to file each original with the named supplier in its invoice month.</p>
      <p><strong>Approval creates an internal receipt only.</strong> No filing, supplier changes, period changes, payments, posting or bank matches. Verify company ownership, supplier identity and original evidence separately.</p>
      <p className="text-xs">The server checks metadata only. Original files stay in this browser. No new AI requests.</p>
      <p className="font-semibold tabular-nums">{lines.length} selected · {remaining.length} set aside{lines.length?" · Invoice totals "+totals(lines):""}</p>
      {reviewed&&<ul className="list-disc space-y-1 pl-5">{lines.map(l=><li className="break-all" key={l.sha256}>{l.supplierRecord} · {l.invoiceNumber} · {l.invoiceDate} · {l.currency} {l.invoiceTotal} · {l.path} · {l.sha256.slice(0,12)}</li>)}</ul>}
      <div className="flex flex-wrap items-center gap-2">
        {!!ready.length&&<button type="button" disabled={busy} className={actionButtonClass("secondary")}
          onClick={()=>choose(selected.length?[]:ready.slice(0,5).map(r=>r.job.item.key))}>{selected.length?"Clear selection":"Select "+Math.min(5,ready.length)+" for review"}</button>}
        <button type="button" disabled={busy||!selected.length} className={actionButtonClass(reviewed?"confirm":"review")} onClick={()=>void submit()}>
          {busy?"Checking originals and records…":reviewed?"Approve plan only":"Check selected plans"}
        </button>
      </div>
      {message&&<p role="status" className="font-medium">{message}</p>}
    </div>
    {!!receipts.length&&<div className="space-y-2 rounded-lg border p-3 text-sm">
      <h3 className="font-semibold">Internal receipts · this tab only</h3>
      {receipts.map(r=><div key={r.reference} className="flex flex-wrap items-center justify-between gap-2">
        <span className="break-all">{r.company} · {new Date(r.approvedAt).toLocaleString()} · {r.items.length} {r.items.length===1?"invoice":"invoices"} · {totals(r.items)}</span>
        <button type="button" className={actionButtonClass("secondary")} onClick={()=>receiptDownload(r)}>Save receipt</button>
      </div>)}
    </div>}
    {!!ready.length&&<div className="space-y-2"><h3 className="font-semibold">Available for review ({ready.length})</h3>{ready.map(card)}</div>}
    {!!remaining.length&&<div className="space-y-2"><h3 className="font-semibold">Set aside ({remaining.length})</h3>{remaining.map(card)}</div>}
    <p className="text-sm text-slate-600">Only prepared drafts appear here. The document list retains duplicates, unsupported files and unprepared items.</p>
  </section>;
}
