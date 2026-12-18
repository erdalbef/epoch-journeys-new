import { z } from "zod";
import { paymentInput, validDate } from "./importPaymentHints";
import type { Job, Checks } from "./prepareImport";

const digest=z.string().regex(/^[a-f0-9]{64}$/);
const text=(n:number)=>z.string().trim().min(1).max(n).regex(/^[^\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+$/u);
export const scope="INTERNAL_FILING_PLAN_ONLY_V1";
export const lifetime=5*60*1000;
export const planItem=paymentInput.extend({
  supplierName:text(200),invoiceNumber:text(150).regex(/[\p{N}\p{L}]/u),
  supplierId:text(128),supplierRecord:text(250),
  sha256:digest,bytes:z.number().int().positive().max(4194304),
  source:text(512),path:text(512).regex(/\.(?:pdf|jpeg|jpg|png|webp)$/i),
  bankKey:digest,bankDate:z.string().refine(validDate)
}).strict();
export type Line=z.infer<typeof planItem>;
export const keyOf=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
export function independent(rows:Line[]){
  return [rows.map(x=>x.bankKey),rows.map(x=>x.sha256),
    rows.map(x=>JSON.stringify([x.supplierId,keyOf(x.invoiceNumber)])),
    rows.map(x=>JSON.stringify([keyOf(x.supplierName),keyOf(x.invoiceNumber)]))]
    .every(a=>new Set(a).size===rows.length);
}
const ticket=z.object({issued:z.number().int().positive(),seal:digest}).strict();
export type Ticket=z.infer<typeof ticket>;
const base={company:text(140),scope:z.literal(scope)};
export const planRequest=z.discriminatedUnion("intent",[
  z.object({...base,intent:z.literal("review"),items:z.array(planItem).min(1).max(5)}).strict(),
  z.object({...base,intent:z.literal("approve-plan"),confirmed:z.literal(true),
    items:z.array(z.object({line:planItem,ticket}).strict()).min(1).max(5)}).strict()
]);
export const reviewResult=z.object({scope:z.literal(scope),writes:z.literal(false),
  results:z.array(z.discriminatedUnion("eligible",[
    z.object({sha256:digest,eligible:z.literal(false),reason:text(240)}),
    z.object({sha256:digest,eligible:z.literal(true),ticket})
  ])).min(1).max(5)});
export type ReviewResult=z.infer<typeof reviewResult>;
export const receiptSchema=z.object({scope:z.literal(scope),writes:z.literal(false),actor:digest,approvedAt:z.number().int().positive(),
  company:text(140),items:z.array(planItem).min(1).max(5),reference:digest,signature:digest,
  effect:z.literal("Review decision only. No filing, payment, posting or bank match.")});
export type Receipt=z.infer<typeof receiptSchema>;
export function lineOf(j:Job,c:Checks|undefined){
  const d=j.saved?.draft,a=c?.crm?.candidates[0],h=c?.bank?.hints[0],r=j.item.row;
  if(!d||!a||!h||j.item.reason||r.status!=="ready")return;
  const p=planItem.safeParse({
    supplierName:d.supplierName,supplierId:a.id,supplierRecord:a.name,invoiceNumber:d.invoiceNumber,
    invoiceDate:d.invoiceDate,documentType:d.documentType,currency:d.currency,invoiceTotal:d.invoiceTotal,
    source:r.source,path:r.path,bytes:r.bytes,sha256:r.sha256,bankKey:h.key,bankDate:h.date
  });
  return p.success?p.data:undefined;
}
// Only valid, explicitly selected invoice face values enter this display.
export function totals(lines:Line[]){
  const sums=new Map<string,number>();
  for(const line of lines){
    const {currency,invoiceTotal}=planItem.parse(line);
    const [whole,fraction=""]=invoiceTotal.split(".");
    const sum=(sums.get(currency)??0)+Number(whole)*100+Number(fraction.padEnd(2,"0"));
    if(!Number.isSafeInteger(sum))throw Error("Amount outside review range.");
    sums.set(currency,sum);
  }
  return [...sums].sort(([a],[b])=>a.localeCompare(b)).map(([c,n])=>
    c+" "+Math.floor(n/100).toLocaleString("en-US")+"."+String(n%100).padStart(2,"0")).join(" · ");
}
