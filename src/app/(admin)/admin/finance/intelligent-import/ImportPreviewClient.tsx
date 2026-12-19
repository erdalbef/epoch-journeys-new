"use client";

import MixedBatch from "./MixedBatch";
import {evidenceClues} from "@/lib/epoch-ai/finance/importRecommendations";
import { canChoose,classify,draftKind,pageScanner,pickInvoices,type Hint,type Kind } from "@/lib/epoch-ai/finance/mixedBatch";
import { readFirstPage } from "@/lib/epoch-ai/finance/localImportPage";
import { singleInvoice } from "@/lib/epoch-ai/finance/filingAdvice";
import PayableFiling from "./PayableFiling";
import {company, keyRef} from "@/lib/epoch-ai/finance/importFiling";
import ApprovalWorkspace from "./ApprovalWorkspace";
import type { Receipt } from "@/lib/epoch-ai/finance/importPlan";
import { prepare, proposal, Pause, type Checks } from "@/lib/epoch-ai/finance/prepareImport";
import { useEffect, useMemo, useRef, useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { buildImportPreview, LIMITS, type Preview } from "@/lib/epoch-ai/finance/importPreview";
import { openSample, reviewRows, type ReviewItem } from "@/lib/epoch-ai/finance/batchReview";
import type { FinancialEvidence } from "@/lib/epoch-ai/finance/financialDuplicate";
import InvoiceRecognitionPanel, { type ReviewDraft } from "./InvoiceRecognitionPanel";

const titles = {held:"Held",decision:"Needs a decision",reviewable:"Ready for review"} as const;
const fmt = (n: number) => n < 1048576 ? Math.ceil(n / 1024) + " KiB" : (n / 1048576).toFixed(2) + " MiB";
const field = "mt-1 w-full rounded-md border border-slate-300 bg-white p-2 text-slate-900";
type Selection = {item: ReviewItem; file: File};
type Reference = {key: string; evidence: FinancialEvidence};

export default function ImportPreviewClient() {
  const [filing,setFiling]=useState<ReviewItem|null>(null);
  const [filed,setFiled]=useState(new Map<string,string>());
  const [reviewing,setReviewing]=useState(false);
  const [receipts,setReceipts]=useState<Receipt[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const scrollPosition = useRef(0);
  const [files, setFiles] = useState<File[]>([]);
  const [entity, setEntity] = useState<string>(company);
  const [advanced,setAdvanced] = useState(false);
  const [pages,setPages]=useState(new Map<string,Hint>());
  const [types,setTypes]=useState(new Map<string,Kind>());
  const [preview, setPreview] = useState<Preview | null>(null);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [current, setCurrent] = useState<Selection | null>(null);
  const [reference, setReference] = useState<Reference | null>(null);
  const [drafts, setDrafts] = useState(new Map<string, ReviewDraft>());
  const [reading, setReading] = useState(false);
  const items = useMemo(() => preview ? reviewRows(preview, files) : [], [preview, files]);
  const eligible = items.filter(i => !i.reason);
  const duplicates = items.filter(i => i.row.status === "duplicate");
  const [chosen,setChosen]=useState<string[]>([]);
  const [authorized,setAuthorized]=useState(false);
  const [checks,setChecks]=useState(new Map<string,Checks>());
  const [notice,setNotice]=useState("");
  const [running,setRunning]=useState(false);
  const [retryAt,setRetryAt]=useState(0);
  const queue=useRef<AbortController|null>(null);
  useEffect(()=>()=>{queue.current?.abort();queue.current=null;},[]);
  function resetChoice(){
    setChosen([]);setAuthorized(false);setNotice("");
  }
  function changeChoice(keys:string[]){
    setChosen(keys);setAuthorized(false);setNotice("");
  }
  function invalidate(key:string){
    setChecks(old=>{const next=new Map(old);next.delete(key);return next});
  }
  const jobs=useMemo(()=>items.filter(i=>!i.reason).map(item=>({item,saved:drafts.get(item.key)})),[items,drafts]);
  const standalone=singleInvoice(items,entity);
  const quick=standalone && !advanced && !reference ? standalone : null;
  const mixedAvailable=!!preview&&!standalone&&!reference&&entity.trim()===company;
  const mixed=mixedAvailable&&!advanced;
  const hints=useMemo(()=>{
    const out=new Map<string,Hint>();
    for(const item of items){
      if(item.reason)continue;
      const saved=drafts.get(item.key),manual=types.get(item.key);
      out.set(item.key,saved?{kind:draftKind(saved),source:"Invoice draft"}:
        manual?{kind:manual,source:"Your choice",pick:manual==="invoice"}:classify(item,pages.get(item.row.sha256)));
    }
    return out;
  },[items,drafts,types,pages]);
  const selected=jobs.filter(j=>quick ? j.item.key===quick.key : chosen.includes(j.item.key));
  const quickSaved=quick?filed.get(quick.row.sha256):undefined;
  const quickDraft=quick?drafts.get(quick.key):undefined;
  function openFiling(item:ReviewItem){
    resetChoice();
    scrollPosition.current=document.getElementById("document-list")?.scrollTop??0;
    setFiling(item);
  }
  const uploads=selected.filter(j=>!j.saved).length;
  const decisions=useMemo(()=>new Map(jobs.map(j=>[j.item.key,proposal(j,jobs,checks,entity.trim())])),[jobs,checks,entity]);
  const available=(key:string)=>key!==reference?.key&&!filed.has(items.find(i=>i.key===key)?.row.sha256??"");
  async function startQueue(){
    if(preview?.errors.length || (mixed && selected.some(({item,saved})=>{
      const h=hints.get(item.key);
      return saved||!h||!canChoose(item,h);
    })))return;
    if(queue.current||lock.current||busy||!entity.trim()||!selected.length||(!quick&&selected.length!==chosen.length)||
      selected.some(j=>!available(j.item.key))||(!authorized&&uploads))return;
    if(Date.now()<retryAt){setNotice("Please wait until "+new Date(retryAt).toLocaleTimeString()+" before continuing.");return}
    const ctrl=new AbortController();
    queue.current=ctrl;setRunning(true);setAuthorized(false);setError("");setNotice("");
    let completed=0;
    try{
      await prepare(selected,ctrl.signal,{
        progress:({item},index)=>{
          invalidate(item.key);
          setNotice("Preparing "+(index+1)+" of "+selected.length+" · "+item.row.path);
        },
        extracted:({item},sample)=>setDrafts(old=>new Map(old).set(item.key,sample)),
        complete:({item},result)=>{
          completed++;
          setChecks(old=>new Map(old).set(item.key,result));
          setChosen(old=>old.filter(key=>key!==item.key));
        }
      });
      if(queue.current===ctrl&&!ctrl.signal.aborted){
        if(quick && completed===1)openFiling(quick);
        else setNotice("Prepared "+completed+" for review. No records changed.");
      }
    }catch(e){
      if(queue.current!==ctrl)return;
      const seconds=e instanceof Pause?e.seconds:0;
      const until=Date.now()+seconds*1000;
      if(seconds)setRetryAt(until);
      const reason=ctrl.signal.aborted?"Stopped. A request already sent may still finish.":e instanceof Pause?e.message:
        "Could not verify the file or response. Check the original and your session.";
      setNotice(completed+" of "+selected.length+" complete. "+reason+
        (seconds?" Try after "+new Date(until).toLocaleTimeString()+".":"")+" Remaining items stay selected.");
    }finally{
      if(queue.current===ctrl){queue.current=null;setRunning(false);}
    }
  }
  const busy = !!progress || reading || running;
  const proofCodes = new Map<string, Set<string>>();
  for (const {row} of items) {
    if (!row.sha256 || !row.proofCode) continue;
    const codes = proofCodes.get(row.sha256) ?? new Set<string>();
    codes.add(row.proofCode);
    proofCodes.set(row.sha256, codes);
  }
  const visible = items.filter(i => {
    const {row, key, reason} = i;
    const d = drafts.get(key)?.draft;
    const match = [row.path, row.proofCode, row.source, d?.invoiceNumber, d?.supplierName]
      .join(" ").toLowerCase().includes(query.trim().toLowerCase());
    if (!match || (kind && row.kind !== kind)) return false;
    if (["held","decision","reviewable"].includes(status)) return !reason && decisions.get(key)?.state===status;
    if (status === "review") return !reason;
    if (status === "draft") return !!d && !reason;
    if (status === "other") return !!reason && row.status !== "duplicate";
    return !status || row.status === status;
  });

  const unprepared=(key:string)=>!drafts.has(key)&&available(key);
  const visibleNew=pickInvoices(visible,hints,unprepared);
  const mixedRows=mixed?items.map(item=>{
    const {row,key,reason}=item;
    const saved=!reason?drafts.get(key):undefined;
    const repeat=!!saved&&jobs.some(j=>j.item.key!==key&&j.saved&&keyRef(j.saved.draft.invoiceNumber||"")===keyRef(saved.draft.invoiceNumber||""));
    const hint=reason?classify(item):hints.get(key)!;
    const local=saved?classify(item,pages.get(row.sha256)):undefined;
    return {item,hint:local?.invoiceRef?{...hint,invoiceRef:local.invoiceRef}:hint,saved,repeat,checks:saved?checks.get(key):undefined,
      decision:saved?decisions.get(key):null,filed:filed.get(row.sha256)};
  }):[];

  const batchClues=mixed?evidenceClues(mixedRows):new Map<string,never>();
  const filingRow=filing?mixedRows.find(r=>r.item.key===filing.key&&!r.item.reason):undefined;
  const filingClue=filingRow?batchClues.get(filingRow.item.key):undefined;

  function clearFilters() {
    setQuery(""); setKind(""); setStatus("");
  }

  async function inspect(next: File[]) {
    if (lock.current || busy) return;
    if (next.length > LIMITS.files || next.reduce((n,f) => n + f.size, 0) > LIMITS.selectedBytes) {
      setError("Selection unchanged. Choose up to 500 files and 128 MiB in total.");
      return;
    }
    lock.current = true;
    resetChoice();
    setError(""); setProgress("Inspecting files locally…");
    try {
      const scanner=pageScanner(readFirstPage);
      const scan=next.length>1||next.some(f=>/\.zip$/i.test(f.name));
      const result = next.length ? await buildImportPreview(next, setProgress,scan?{onLocalPdf:scanner.visit}:{}) : null;
      const available = result ? reviewRows(result, next) : [];
      const present = new Set(available.map(i => i.key));
      const primaries = new Set(available.filter(i => i.row.status === "ready").map(i => i.key));
      if (next.length > files.length && [...drafts.keys()].some(key => present.has(key) && !primaries.has(key))) {
        setError("Selection unchanged. An added duplicate would replace an edited original. Omit the duplicate to keep your draft.");
        return;
      }
      if (next.length >= files.length && [...drafts.keys()].some(key => !present.has(key))) {
        setError("Selection unchanged. An original with a draft could not be verified. Check the files before adding more.");
        return;
      }
      setDrafts(old => new Map([...old].filter(([key]) => present.has(key))));
      if (reference && !available.some(i => i.key === reference.key && !i.reason)) {
        setReference(null);
        if (next.length) setError("Comparison cleared. Review the original again before comparing.");
      }
      setChecks(old=>new Map([...old].filter(([key])=>primaries.has(key))));
      if(!next.length){setReceipts([]);setFiled(new Map())}
      setPages(scanner.hints);setTypes(new Map());
      setAdvanced(false); setFiles(next); setPreview(result); clearFilters();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not inspect the selection.");
    } finally {
      lock.current = false;
      setProgress("");
    }
  }

  function add(added: File[]) {
    if (added.length) void inspect([...files, ...added]);
  }

  function allowDiscard() {
    return (!drafts.size && !reference && !receipts.length) ||
      window.confirm("Discard drafts, comparisons and any internal receipts in this tab? Original files are unchanged.");
  }

  async function select(item: ReviewItem) {
    if (lock.current || busy || item.reason || !entity.trim() || item.key === reference?.key) return;
    lock.current = true;
    setError(""); setProgress("Checking the selected original…");
    try {
      const file = await openSample(item);
      scrollPosition.current = document.getElementById("document-list")?.scrollTop ?? 0;
      resetChoice();
      setCurrent({item, file});
      requestAnimationFrame(() => document.getElementById("invoice-review")?.focus());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to open this sample.");
    } finally {
      lock.current = false;
      setProgress("");
    }
  }

  function back() {
    setCurrent(null);
    requestAnimationFrame(() => {
      const list = document.getElementById("document-list");
      if (list) list.scrollTop = scrollPosition.current;
      document.getElementById("batch-list")?.focus();
    });
  }

  function retain(evidence: FinancialEvidence) {
    if (!current || reading) return;
    setReference({key: current.item.key, evidence: {...evidence}});
    setCurrent(null); clearFilters();
    const others = eligible.filter(i => i.key !== current.item.key);
    if (others.length === 1) void select(others[0]);
    else requestAnimationFrame(() => document.getElementById("batch-list")?.focus());
  }

  function download() {
    if (!preview || !entity.trim()) return;
    const data = {
      version: 1, entityLabel: entity.trim(), createdAt: new Date().toISOString(),
      scope: "browser-local preview only; no existing-record check or financial posting",
      ...preview
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:"application/json"}));
    const a = document.createElement("a");
    a.href = url; a.download = "epoch-finance-import-preview.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  if(filing)return <PayableFiling key={filing.key} item={filing} sample={drafts.get(filing.key)}
    suggestedRef={mixed&&hints.get(filing.key)?.kind==="proof"?hints.get(filing.key)?.reference:undefined}
    batchClue={filingClue}
    batchWarning={filingRow?.decision?.state==="held"?filingRow.decision.next:undefined}
    checks={checks.get(filing.key)}
    edit={()=>{setFiling(null);void select(filing)}}
    onChecks={value=>setChecks(old=>new Map(old).set(filing.key,value))}
    back={()=>{setFiling(null);back()}}
    done={id=>{setFiled(old=>new Map(old).set(filing.row.sha256,id));invalidate(filing.key)}}/>;
  if(reviewing)return <ApprovalWorkspace jobs={jobs.filter(j=>!filed.has(j.item.row.sha256))} checks={checks} company={entity.trim()} receipts={receipts}
    onReceipt={r=>setReceipts(old=>[r,...old])}
    onBack={()=>{setReviewing(false);back()}}
    onEdit={j=>{setReviewing(false);void select(j.item)}}/>;

  if (current) {
    const {item, file} = current;
    return (
      <section id="invoice-review" tabIndex={-1} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" disabled={busy} onClick={back} className={actionButtonClass("secondary")}>
            Back to documents
          </button>
          <p className="text-sm text-slate-600">Invoice edits stay in this tab. Complete any CRM action before leaving. Searches reset on return.</p>
        </div>
        <p className="break-all text-sm font-medium">
          {item.archive ? item.row.source + " / " : ""}{item.row.path} · {fmt(item.row.bytes)} · SHA-256 {item.row.sha256.slice(0,12)}
        </p>
        {reference && <div className="rounded-lg bg-blue-50 p-3 text-sm text-blue-950">
          Comparing with <strong>{reference.evidence.originalFileName}</strong>
          <button type="button" className="ml-3 underline" disabled={busy} onClick={() => setReference(null)}>Clear comparison</button>
        </div>}
        <InvoiceRecognitionPanel
          key={item.key}
          file={file} proofCode={item.row.proofCode} entityLabel={entity.trim()} sha256={item.row.sha256}
          referenceEvidence={reference?.evidence ?? null}
          saved={drafts.get(item.key)}
          onDraft={value => {invalidate(item.key);setDrafts(old => new Map(old).set(item.key, value));}}
          onReading={setReading} onCapture={retain} onRemoveCurrent={back}
        />
      </section>
    );
  }

  const queueControls=<>
          {!!selected.length && !running && <div className="mt-3 space-y-2">
            <p className="font-semibold">{entity.trim()||"Enter a company label"} · {uploads} for OpenAI · {selected.length-uploads} internal only</p>
            <ul className="space-y-1">
              {selected.map(({item,saved})=><li key={item.key} className="break-all">
                <strong>{saved?"Internal only":"OpenAI"}</strong> · {item.archive?item.row.source+" / ":""}{item.row.path} · {fmt(item.row.bytes)} · {item.row.sha256.slice(0,12)}
              </li>)}
            </ul>
            <p>Epoch will search supplier names, financial records and eligible bank movements using draft fields. Company ownership and payment remain unverified.</p>
            {uploads>0&&<label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={authorized} disabled={busy||!entity.trim()} onChange={e=>setAuthorized(e.target.checked)}/>
              I authorize sending only the samples marked OpenAI above to Epoch and OpenAI for invoice extraction. Each sample may incur an API charge.
            </label>}
            <button type="button" className={actionButtonClass("review")} disabled={busy||!entity.trim()||(uploads>0&&!authorized)}
              onClick={()=>void startQueue()}>{uploads?(mixed?"Analyze selected invoices":"Prepare selected invoices"):"Refresh internal checks"}</button>
          </div>}
          {notice&&<p role="status" className="mt-2 break-all font-medium">{notice}</p>}
          {running&&<button type="button" className={actionButtonClass("attention")} onClick={()=>queue.current?.abort()}>Stop preparation</button>}
  </>;
  return (
    <section className="space-y-4 text-slate-900">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap gap-2 text-xs font-bold uppercase tracking-wider">
          <span className="text-blue-800">01 · Upload</span>
          <span className="text-slate-500">/</span>
          <span className={files.length?"text-blue-800":"text-slate-600"}>02 · Analyze</span>
          <span className="text-slate-500">/</span>
          <span className="text-slate-600">03 · Review &amp; approve</span>
        </div>
        <div className="grid items-end gap-4 md:grid-cols-2">
          <label className="text-sm font-semibold">
            Company label for preview
            <input className={field} disabled={busy} placeholder="Enter company name" value={entity}
              onChange={e => {
                if (e.target.value.trim() !== entity.trim() && (drafts.size || reference)) {
                  if (!allowDiscard()) return;
                  setReceipts([]);setDrafts(new Map()); setReference(null);setChecks(new Map());
                }
                resetChoice();setTypes(new Map());setAdvanced(false);setEntity(e.target.value);
              }} />
          </label>
          <div className="flex flex-wrap gap-2">
            <input hidden ref={picker} type="file" multiple disabled={busy}
              accept=".zip,.pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.txt,.csv"
              onChange={e => {add(Array.from(e.target.files ?? [])); e.target.value = "";}} />
            <button type="button" disabled={busy} className={actionButtonClass("review")}
              onClick={() => picker.current?.click()}>{files.length ? "Add more files" : "Choose files"}</button>
            {!!files.length && <button type="button" disabled={busy} className={actionButtonClass("secondary")}
              onClick={() => {if (allowDiscard()) void inspect([]);}}>Clear batch</button>}
          </div>
        </div>
        {!files.length && <p className="mt-2 text-sm text-slate-600">Check the company on the original. The default company is editable. In a batch, Epoch checks PDF first pages locally to suggest document types.</p>}
        <div className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-sm"
          onDragOver={e => e.preventDefault()}
          onDrop={e => {e.preventDefault(); if (!busy) add(Array.from(e.dataTransfer.files));}}>
          <strong>Drop files or ZIPs here.</strong> Inspection runs in this browser. Only authorized samples go to OpenAI.
          <p className="mt-1 text-xs text-slate-600">500 documents · 128 MiB selected · 100 MiB per ZIP · 20 MiB per document · No nested ZIPs</p>
        </div>
        {!!files.length && <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium text-blue-800">Manage {files.length} selected {files.length === 1 ? "file" : "files"} · {fmt(files.reduce((n,f) => n+f.size,0))}</summary>
          <ul className="max-h-56 overflow-y-auto">
            {files.map((file,index) => <li key={index} className="flex items-center justify-between gap-2 border-b py-1">
              <span className="break-all">{file.name} · {fmt(file.size)}</span>
              <button type="button" disabled={busy} className={actionButtonClass("secondary")}
                onClick={() => {
                  const affected = items.some(i => i.row.source === file.name && drafts.has(i.key));
                  if (files.length===1 ? allowDiscard() : !affected || window.confirm("Remove this source and discard its associated drafts?")) {
                    void inspect(files.filter((_,i) => i !== index));
                  }
                }}>Remove</button>
            </li>)}
          </ul>
        </details>}
        {progress && <p role="status" className="mt-3 break-all text-sm">{progress}</p>}
        {error && <p role="alert" className="mt-3 text-sm text-red-800">{error}</p>}
      </div>
      {standalone && !reference && !quick && <button type="button" className={actionButtonClass("secondary")} disabled={busy}
        onClick={()=>{resetChoice();setAdvanced(false)}}>Return to single document</button>}
      {quick && <div id="batch-list" tabIndex={-1} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="break-all text-lg font-bold text-[#001F3F]">{quick.row.path}</h2>
            <p className="mt-1 text-sm text-slate-600">{company} · {fmt(quick.row.bytes)} · {quick.row.sha256.slice(0,12)}</p>
          </div>
          <button type="button" disabled={busy} className={actionButtonClass("secondary")}
           onClick={()=>{resetChoice();setAdvanced(true)}}>All tools</button>
        </div>
        {quickSaved?<a className="font-semibold text-green-800 underline" href={"/admin/supplier-payables/"+quickSaved}>Filed · Open payable</a>
        :running?<button type="button" className={actionButtonClass("attention")} onClick={()=>queue.current?.abort()}>Stop preparation</button>
        :quickDraft?<div className="space-y-3">
           <p className="break-words">{quickDraft.draft.supplierName} · {quickDraft.draft.invoiceNumber} · {quickDraft.draft.currency} {quickDraft.draft.invoiceTotal}</p>
           <button type="button" disabled={busy} className={actionButtonClass("review")} onClick={()=>openFiling(quick)}>Review invoice</button>{" "}
           <button type="button" disabled={busy} className={actionButtonClass("secondary")} onClick={()=>void select(quick)}>Edit details</button>
        </div>:<div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4 lg:col-span-2">
            <h3 className="font-bold text-blue-950">Supplier invoice</h3>
            <p className="text-sm">Epoch checks the supplier, duplicates, existing payments and possible bank matches. You approve any filing separately.</p>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" disabled={busy} checked={authorized} onChange={e=>setAuthorized(e.target.checked)}/>
              I authorize sending this one non-confidential file to Epoch and OpenAI for invoice extraction. An API charge may apply.
            </label>
            <button type="button" className={actionButtonClass("review")} disabled={busy||!authorized} onClick={()=>void startQueue()}>Analyze invoice</button>
          </div>
          <div className="space-y-3 rounded-xl border border-slate-200 p-4">
            <h3 className="font-bold">Payment proof</h3>
            <p className="text-sm">Find a recorded payment by invoice number. No AI upload.</p>
            <button type="button" className={actionButtonClass("review")} disabled={busy} onClick={()=>openFiling(quick)}>Payment proof</button>
          </div>
        </div>}
        {notice && <p role="status" className="break-words text-sm font-semibold">{notice}</p>}
        <p className="text-xs text-slate-600">All tools includes manual review, comparisons, internal plans and export. Keep this tab open until filing is complete.</p>
      </div>}
      {mixedAvailable&&advanced&&<button type="button" disabled={busy} className={actionButtonClass("secondary")} onClick={()=>{resetChoice();clearFilters();setAdvanced(false)}}>Back to batch review</button>}
      {preview&&mixed&&<div id="batch-list" tabIndex={-1} className="rounded-xl border border-slate-200 bg-white p-4">
        {!!preview.errors.length&&<div role="alert" className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
         <strong>Inspection incomplete. Remove the affected source before review.</strong>
         <ul>{preview.errors.map((message,i)=><li className="break-all" key={i}>{message}</li>)}</ul>
        </div>}
        <MixedBatch rows={mixedRows} clues={batchClues} invalid={!!preview.errors.length} busy={busy} chosen={chosen} change={changeChoice}
         suggested={items.filter(item=>!item.reason&&unprepared(item.key)&&hints.get(item.key)?.pick).map(i=>i.key)}
         override={(key,value)=>{resetChoice();setTypes(old=>{const map=new Map(old);if(value)map.set(key,value);else map.delete(key);return map;})}}
         review={openFiling} edit={item=>void select(item)} tools={()=>{resetChoice();clearFilters();setAdvanced(true)}}>
         {queueControls}
        </MixedBatch>
      </div>}
      {preview && !quick && !mixed && <div id="batch-list" tabIndex={-1} className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold text-[#001F3F]">Documents ({items.length})</h2>
          <button type="button" className={actionButtonClass("secondary")} disabled={busy || !entity.trim()} onClick={download}>
            Export local manifest (JSON)
          </button>
        </div>
        <p role="status" className="text-sm">
          {eligible.length} eligible for sample review · {duplicates.length} exact {duplicates.length === 1 ? "duplicate" : "duplicates"} · {items.length-eligible.length-duplicates.length} preview only
          <span className="block text-xs text-slate-600">{items.filter(i => i.row.status === "ready").length} unique inspected · {items.filter(i => ["empty","unsupported"].includes(i.row.status)).length + preview.errors.length} skipped or failed</span>
        </p>
        {!!preview.errors.length && <div role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
          <strong>Inspection incomplete. Remove the affected source before AI review.</strong>
          <ul>{preview.errors.map((message,i) => <li key={i} className="break-all">{message}</li>)}</ul>
        </div>}
        {reference && <div className="space-y-2 rounded-lg bg-blue-50 p-3 text-sm text-blue-950">
          <p className="break-all"><strong>Compare with {reference.evidence.originalFileName}</strong> · {reference.evidence.supplierName} {reference.evidence.invoiceNumber} · {reference.evidence.currency} {reference.evidence.invoiceTotal}</p>
          <p>Choose another invoice below or add files to this batch.</p>
          <button type="button" className={actionButtonClass("secondary")} disabled={busy} onClick={() => setReference(null)}>Clear comparison</button>
        </div>}
        {!entity.trim() && <p className="text-sm font-medium text-amber-900">Enter a company label to review or export. The label does not verify ownership.</p>}
        {(drafts.size>0||receipts.length>0)&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 p-3 text-sm">
          <div><strong>Filing plan</strong> · {drafts.size} drafts · {receipts.length} internal receipts
            <p>{reference?"Clear the comparison to review plans.":"Internal review only. Use Review invoice below to file an original."}</p>
          </div>
          <button type="button" className={actionButtonClass("review")}
            disabled={busy||!!reference||!entity.trim()||(!receipts.length&&!!preview.errors.length)}
            onClick={()=>{resetChoice();setReviewing(true)}}>Review filing plan</button>
        </div>}
        {!!jobs.length && <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">Prepare supplier invoices</h3>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={actionButtonClass("secondary")} disabled={busy||!visibleNew.length}
                onClick={()=>changeChoice(visibleNew.slice(0,5))}>{visibleNew.length?"Select suggested invoices ("+visibleNew.length+")":"Choose invoices individually"}</button>
              {!!chosen.length&&<button type="button" className={actionButtonClass("secondary")} disabled={busy}
                onClick={resetChoice}>Clear selection</button>}
            </div>
          </div>
          <p className="mt-1">Choose only non-confidential invoices for AI extraction. For payment evidence, use Payment proof next to the file below. Keep this tab open.</p>
          {queueControls}
        </div>}
        {!!drafts.size && <div className="space-y-2 text-sm">
          <div className="flex flex-wrap gap-2">
            {(["held","decision","reviewable"] as const).map(k=><button type="button" key={k}
              className={actionButtonClass(status===k?"review":"secondary")} aria-pressed={status===k}
              onClick={()=>{setQuery("");setKind("");setStatus(status===k?"":k)}}>
              {titles[k]} ({Array.from(decisions.values()).filter(x=>x?.state===k).length})
            </button>)}
          </div>
          <p>Advisory only. Verify the company, original, supplier identity and period. No filing, posting or bank matching occurs here.</p>
        </div>}
        <div className="grid gap-3 text-sm md:grid-cols-3">
          <label>Find documents<input className={field} value={query} placeholder="File, proof code, supplier or invoice"
            onChange={e=>setQuery(e.target.value)}/></label>
          <label>Document type<select className={field} value={kind} onChange={e=>setKind(e.target.value)}>
            <option value="">All types</option>
            {Array.from(new Set(items.map(i=>i.row.kind))).sort().map(k=><option key={k}>{k}</option>)}
          </select></label>
          <label>Review status<select className={field} value={status} onChange={e=>setStatus(e.target.value)}>
            <option value="">All statuses</option><option value="held">Held</option><option value="decision">Needs a decision</option><option value="reviewable">Ready for review</option><option value="review">Eligible samples</option>
            <option value="draft">Drafts</option><option value="duplicate">Exact duplicates</option>
            <option value="other">Preview only</option><option value="ready">Unique inspected files</option>
            <option value="unsupported">Unsupported</option><option value="empty">Empty</option>
          </select></label>
        </div>
        {(query || kind || status) && <p className="text-sm">{visible.length} of {items.length} shown
          <button type="button" className="ml-3 text-blue-800 underline" onClick={clearFilters}>Reset filters</button></p>}
        <div id="document-list" className="max-h-[32rem] divide-y overflow-y-auto">
          {visible.map(({row,key,reason,...rest},index) => {
            const related = Array.from(proofCodes.get(row.sha256) ?? []).filter(code => code !== row.proofCode);
            const draft = drafts.get(key)?.draft;
            const decision=!reason?decisions.get(key):null;
            const result=filed.get(row.sha256);
            const sameInvoice=draft&&jobs.some(j=>j.item.key!==key&&j.saved&&keyRef(j.saved.draft.invoiceNumber||"")===keyRef(draft.invoiceNumber||""));
            const canOpen=!busy&&!reference&&!sameInvoice&&entity.trim()===company;
            return <div key={index} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              {!reason&&available(key)&&<input type="checkbox" aria-label={"Select "+row.path+" "+row.sha256.slice(0,12)}
                disabled={busy||(!chosen.includes(key)&&chosen.length>=5)} checked={chosen.includes(key)}
                className="h-5 w-5 accent-blue-700"
                onChange={e=>changeChoice(e.target.checked?[...chosen,key]:chosen.filter(k=>k!==key))}/>}
              <div className="min-w-0 flex-1 basis-52 break-all">
                <p className="font-semibold">{row.path}</p>
                <p className="text-xs text-slate-600">{rest.archive && row.source + " · "}{row.kind} · {fmt(row.bytes)}
                  {row.proofCode && " · "+row.proofCode}{!!related.length && " · Related "+related.join(", ")}
                  {row.sha256 && " · "+row.sha256.slice(0,12)}</p>
                {row.duplicateOf && <p className="text-xs text-amber-900">Primary file · {row.duplicateOf.split(" :: ").length===2 && row.duplicateOf.split(" :: ")[0]===row.duplicateOf.split(" :: ")[1] ? row.duplicateOf.split(" :: ")[0] : row.duplicateOf}</p>}
                {draft && <p className="text-sm text-blue-900">Draft · {draft.supplierName} {draft.invoiceNumber} · {draft.currency} {draft.invoiceTotal} · {draft.invoiceDate || "Date unclear"} · {draft.documentType?.replaceAll("_"," ")||"Type unclear"}</p>}
                {decision&&!result&&<div className="mt-1 space-y-1 break-words">
                  <p className={decision.state==="reviewable"?"text-blue-900":"text-amber-900"}>
                    <strong>Internal plan · {titles[decision.state]}</strong> · {decision.next}
                  </p>
                  {!!(decision.details.length||decision.reasons.length>1)&&<details>
                    <summary className="cursor-pointer font-medium text-blue-800">Evidence and remaining questions</summary>
                    <ul className="list-disc pl-5">{[...decision.reasons.slice(1),...decision.details].map((line,i)=><li key={i}>{line}</li>)}</ul>
                    <p className="text-xs text-slate-600">Bank hints cover eligible final invoices and unmatched outgoing amounts on one active account within 366 days either side. A name or reference is also required. Contract counts do not verify terms.</p>
                  </details>}
                </div>}
              </div>
              {result?<a className="font-semibold text-emerald-800 underline" href={"/admin/supplier-payables/"+result}>Filed · Open payable</a>:<>
              {!reason&&key!==reference?.key&&<div className="flex max-w-xs flex-col gap-1">
                <button type="button" className={actionButtonClass("review")} disabled={!canOpen}
                  onClick={()=>{
                    if(!canOpen)return;
                    openFiling({row,key,reason,...rest});
                  }}>{draft?"Review invoice":"Payment proof"}</button>
                {sameInvoice?<span>Compare repeated invoice numbers first.</span>:entity.trim()!==company?<span>Filing is available for {company} only. Verify the company first.</span>:null}
              </div>}
              {reason || key === reference?.key
                ? <span className="text-sm font-medium text-slate-700">{reason || "Comparison reference"}</span>
                : <button type="button" disabled={busy || !entity.trim()} className={actionButtonClass("review")}
                  onClick={() => void select({row,key,reason,...rest})}>{draft ? "Resume draft" : "Review sample"}</button>}</>}
            </div>;
          })}
        </div>
        <p className="text-xs text-slate-600">Types are inferred from filenames. Duplicate checks here compare file contents within this batch. Only non-confidential sample PDFs and images up to 4 MiB qualify for optional recognition. Drafts are temporary. No financial record is created by preview.</p>
      </div>}
    </section>
  );
}
