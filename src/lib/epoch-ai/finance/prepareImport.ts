import { z } from "zod";
import { openSample, type ReviewItem } from "./batchReview";
import { compareFinancialEvidence } from "./financialDuplicate";
import { paymentInput, validReference, validDate, validAmount } from "./importPaymentHints";
import { validateInvoiceExtraction } from "./invoiceExtraction";

type Draft = Record<string,string>;
export type Sample = {draft:Draft;original:Draft;duplicates:string[]};
const hintSchema=z.object({
  automaticAction:z.literal(false),entityScopeVerified:z.literal(false),
  available:z.boolean(),limited:z.boolean(),hints:z.array(z.object({
    key:z.string().regex(/^[a-f0-9]{64}$/),date:z.string().refine(validDate),
    reasons:z.array(z.string().max(160)).min(2).max(3)
  })).max(8)
});
const crmSchema=z.object({
  supplierName:z.string(),truncated:z.boolean(),identityVerified:z.literal(false),automaticAction:z.literal(false),
  searchScope:z.literal("EXACT_COMMERCIAL_OR_LEGAL_NAME"),
  candidates:z.array(z.object({id:z.string().optional(),name:z.string(),status:z.string(),registeredContractCount:z.number().int().nonnegative()})).max(10)
});
const groups=["expenses","documents","payables","sales"] as const;
const record=z.object({id:z.string().min(1)});
const records=z.array(record).max(10);
const payableRows=z.array(record.extend({
  invoiceNumber:z.string().nullish(), invoiceDate:z.string().nullish(),
  documentType:z.string().nullish(), supplierNameMatches:z.boolean().nullish(),
  approvedAmount:z.string().optional(),currency:z.string().optional(),cancelled:z.boolean().optional(),
  approvalStatus:z.string().optional(),recordedPaymentStatus:z.string().optional()
})).max(10);
const documentRows=z.array(record.extend({
  supplierPayableId:z.string().nullish(),supplierPayablePaymentId:z.string().nullish(),
  type:z.string().optional(),storedFingerprintTagMatches:z.boolean().optional()
})).max(10);
const recordSchema=z.object({
  automaticAction:z.literal(false),entityScopeVerified:z.literal(false),searchedReference:z.string(),
  expenses:records,documents:documentRows,payables:payableRows,sales:records,
  truncated:z.object({expenses:z.boolean(),documents:z.boolean(),payables:z.boolean(),sales:z.boolean()})
});
export type Checks={
  crm?:z.infer<typeof crmSchema>;
  finance?:z.infer<typeof recordSchema>;
  bank?:z.infer<typeof hintSchema>;
};
export class Pause extends Error {
  constructor(message:string,readonly seconds=0){super(message)}
}
type Route="supplier-invoice-draft"|"existing-records"|"supplier-crm-search"|"import-payment-hints";
async function request(route:Route,body:FormData|Record<string,string>,signal:AbortSignal):Promise<unknown>{
  signal.throwIfAborted();
  const file=body instanceof FormData;
  if (file!==(route==="supplier-invoice-draft")) throw new Pause("Request type changed.");
  const timeout=new AbortController();
  const stop=()=>timeout.abort();
  signal.addEventListener("abort",stop,{once:true});
  const timer=setTimeout(stop,file?70000:30000);
  try{
    const r=await fetch("/api/admin/epoch-ai/finance/"+route,{
      method:"POST",credentials:"same-origin",mode:"same-origin",redirect:"error",cache:"no-store",
      headers:file?{"X-Epoch-AI-Authorization":"confirmed"}:{"Content-Type":"application/json"},
      body:file?body:JSON.stringify(body),signal:timeout.signal
    });
    if(r.status===429){
      const wait=Number(r.headers.get("retry-after"));
      throw new Pause("Rate limit reached. No automatic retry.",Number.isSafeInteger(wait)&&wait>0?wait:600);
    }
    if(r.status===401||r.status===403)throw new Pause("Access expired or denied. Check your admin session.");
    if(!r.ok)throw new Pause("Request failed ("+r.status+"). Check the selected sample before continuing.");
    return await r.json();
  }finally{clearTimeout(timer);signal.removeEventListener("abort",stop)}
}

async function recognize(item:ReviewItem,signal:AbortSignal):Promise<Sample>{
  const file=await openSample(item);
  signal.throwIfAborted();
  const form=new FormData();
  form.append("file",file,file.name);
  const response=z.object({draft:z.unknown(),possibleDuplicates:z.array(z.object({title:z.string()})).max(5)})
    .parse(await request("supplier-invoice-draft",form,signal));
  const parsed=validateInvoiceExtraction(response.draft);
  const original:Draft={};
  for(const [key,value] of Object.entries(parsed)) original[key]=value??"";
  return {original,draft:{...original},duplicates:response.possibleDuplicates.map(d=>d.title)};
}

export async function inspectDraft(d:Draft,sha256:string,signal:AbortSignal):Promise<Checks>{
  const supplierName=d.supplierName?.trim()??"",invoiceNumber=d.invoiceNumber?.trim()??"";
  const result:Checks={};
  if(supplierName && supplierName.length<=200){
    result.crm=crmSchema.parse(await request("supplier-crm-search",{supplierName},signal));
    if(result.crm.supplierName!==supplierName)throw new Pause("Supplier response changed.");
  }
  if(validReference(invoiceNumber)&&supplierName.length<=250){
    result.finance=recordSchema.parse(await request("existing-records",{invoiceNumber,supplierName,sha256},signal));
    if(result.finance.searchedReference!==invoiceNumber)throw new Pause("Reference response changed.");
  }
  const bank=await inspectBank(d,signal);
  if(bank)result.bank=bank;
  return result;
}

export async function inspectBank(d:Draft,signal:AbortSignal){
  const supplierName=d.supplierName?.trim()??"",invoiceNumber=d.invoiceNumber?.trim()??"";
  const payment=paymentInput.safeParse({supplierName,invoiceNumber,invoiceTotal:d.invoiceTotal,
    currency:d.currency,invoiceDate:d.invoiceDate,documentType:d.documentType});
  if(payment.success)return hintSchema.parse(await request("import-payment-hints",payment.data,signal));
}

export type Job={item:ReviewItem;saved?:Sample};
export async function prepare(jobs:readonly Job[],signal:AbortSignal,events:{
  progress:(job:Job,index:number)=>void;
  extracted:(job:Job,sample:Sample)=>void;
  complete:(job:Job,checks:Checks)=>void;
}){
  if(!jobs.length||jobs.length>5||new Set(jobs.map(j=>j.item.row.sha256)).size!==jobs.length||
    jobs.some(j=>j.item.reason||j.item.row.status!=="ready"))throw new Pause("Choose up to five distinct eligible files.");
  for(const [index,job] of jobs.entries()){
    signal.throwIfAborted();
    events.progress(job,index);
    const sample=job.saved??await recognize(job.item,signal);
    signal.throwIfAborted();
    if(!job.saved)events.extracted(job,sample);
    const result=await inspectDraft(sample.draft,job.item.row.sha256,signal);
    signal.throwIfAborted();
    events.complete(job,result);
  }
}

export function proposal(job:Job,jobs:Job[],all:Map<string,Checks>,entityLabel:string){
  const key=job.item.key,s=job.saved,c=all.get(key);
  if(!s)return null;
  const d=s.draft;
  const hold:string[]=[],questions:string[]=[],details:string[]=[];
  if(!validReference(d.invoiceNumber??""))questions.push("Check the original reference or retain as supporting evidence.");
  if(!validDate(d.invoiceDate??"")||!validAmount(d.invoiceTotal??"")||!/^[A-Z]{3}$/.test(d.currency??""))
    questions.push("Verify the invoice date, amount and currency.");
  if(d.documentType!=="FINAL_INVOICE")questions.push("Confirm document type and treatment separately.");
  if(/novotel/i.test(d.supplierName??""))hold.push("Disputed supplier. Review separately.");
  if(s.duplicates.length)hold.push("Initial extraction found a possible payable. Review before filing.");
  const asEvidence=(x:Job)=>({...x.saved?.draft,entityLabel,originalFileName:x.item.row.path,sha256:x.item.row.sha256});
  for(const other of jobs){
    if(other.item.key===key||!other.saved)continue;
    const b=other.saved.draft;
    if(d.supplierName?.trim()&&b.supplierName?.trim()&&validReference(d.invoiceNumber??"")&&validReference(b.invoiceNumber??"")){
      const cmp=compareFinancialEvidence(asEvidence(job),asEvidence(other));
      if(cmp.status!=="no-match")hold.push(cmp.label+" · "+other.item.row.path);
    }
    if(c?.bank?.hints.some(h=>all.get(other.item.key)?.bank?.hints.some(k=>k.key===h.key)))
      hold.push("Shared bank movement with "+other.item.row.path+".");
  }
  if(!c)questions.push("Select this draft to refresh internal checks.");
  else{
    if(c.crm?.truncated)hold.push("Supplier results were limited.");
    const names=c.crm?.candidates??[];
    if(!names.length)questions.push("Check the supplier name or review a new CRM draft.");
    else if(names.length>1)hold.push("Several suppliers share this name.");
    else{
      const a=names[0];
      details.push("CRM candidate · "+a.name+" · "+a.status+" · Contracts on file "+a.registeredContractCount);
      if(!a.registeredContractCount)questions.push("Check the agreement or supporting terms.");
      if(a.status!=="ACTIVE")questions.push("Check this supplier’s status.");
    }
    if(!c.finance)questions.push("Financial record search incomplete.");
    else{
      const f=c.finance;
      if(groups.some(g=>f.truncated[g]))hold.push("Financial search was limited.");
      const hits=groups.filter(g=>f[g].length).map(g=>g+" "+f[g].length);
      if(hits.length)hold.push("Inspect existing records before filing · "+hits.join(", "));
      else details.push("No reference or stored tag found. Original file coverage is incomplete.");
    }
    if(!c.bank?.available)questions.push("Payment evidence needs separate review.");
    else{
      if(c.bank.limited||c.bank.hints.length>1)hold.push("Limited or competing bank candidates.");
      if(!c.bank.hints.length)questions.push("Check payment proof, cash funding or partial payments.");
      for(const h of c.bank.hints)details.push("Possible outgoing movement · "+h.date+" · "+h.reasons.join(" · "));
    }
  }
  const state:"held"|"decision"|"reviewable"=hold.length?"held":questions.length?"decision":"reviewable";
  return {state,reasons:[...hold,...questions],details,
    next:hold[0]??questions[0]??"Review the original, supplier and bank evidence together. Payment remains unverified."};
}
