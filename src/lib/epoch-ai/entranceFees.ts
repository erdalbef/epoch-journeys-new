import { attractionLookupKey } from "../attractions/catalogue";
import { link } from "./destinationResearch";

export const feeQuestion = "List entrance fees by day and attraction with the total per person.";
export function wantsFees(message:string) {
  return /\b(?:(?:entrance|entry|admission|attraction|ticket) (?:fee|price|cost|rate)s?|paid sites|admissions)\b/i.test(message)
    && !/\b(?:guides?|restaurants?|lunch|meals?|boats?|all (?:tour )?services|compare|explain|why|details?|detailed|policy|policies|draft|email|contract|quotation|invoice|exclusions?|inclusions?|refunds?)\b/i.test(message);
}
export type Visit = {day:number; name:string; city:string; country:string};
export type FeeRow = Visit & {
  amount:string|null; currency:string; booking:string; state:"new"|"existing"|"review"; version:string;
};
export type FeeList = {rows:FeeRow[]; incomplete:boolean};
export type FeeLead = {title:string; url:string; excerpt:string};
export function visitKey(v:Visit) { return attractionLookupKey(v.name,v.country,v.city); }

// Public, reusable booking links only. Never extract links from arbitrary notes.
export function publicUrl(value:string) {
  if(value.length>600 || !/^https:\/\//i.test(value) || /[\s\\@<>]|%0[ad]/i.test(value))return "";
  try {
    const u=new URL(value);
    if(u.username || u.password || u.port || u.hash || !link(u.origin+u.pathname))return "";
    for(const [k,v] of u.searchParams) {
      if(!/^(lang|language|locale|culture|id|product|productId|event|eventId|venue|date|page|ticket|action|category|item|option|view|museum|site|aid)$/i.test(k)
        || !/^[\p{L}\d_.-]{1,80}$/u.test(v))return "";
    }
    return u.href.length<=600 ? u.href : "";
  } catch {return "";}
}
export const bookingLabel="Verified booking URL: ";
export function bookingUrl(notes:string|null) {
  const lines=(notes||"").split(/\r?\n/).filter(s=>s.startsWith(bookingLabel));
  return lines.length===1 ? publicUrl(lines[0].slice(bookingLabel.length).trim()) : "";
}

export function cents(value:string|null) {
  if(!value || !/^\d{1,10}(?:\.\d{1,2})?$/.test(value))return null;
  const [whole,part=""]=value.split(".");
  return Number(whole)*100+Number(part.padEnd(2,"0"));
}
function money(n:number,currency:string) {
  return currency+" "+Math.floor(n/100)+"."+String(n%100).padStart(2,"0");
}
export function feeLabel(r:FeeRow) {
  const n=cents(r.amount);
  return n===null?"Pending":n===0?"Free":money(n,r.currency);
}
export function feeTotal(list:FeeList) {
  const sums=new Map<string,number>();
  let pending=0;
  for(const row of list.rows){
    const n=cents(row.amount);
    if(n===null)pending++;
    else if(n>0)sums.set(row.currency,(sums.get(row.currency)??0)+n);
  }
  const partial=!!pending||list.incomplete;
  const label=(partial && sums.size?"Subtotal":"Total")+" per person";
  const amount=[...sums].map(([cc,n])=>money(n,cc)).join(" + ");
  const flags=[pending?pending+" pending":"",list.incomplete?"incomplete":""].filter(Boolean).join(" · ");
  return {label, value:[amount || (!partial&&list.rows.length?"Free":""),flags].filter(Boolean).join(" · ")||"Pending"};
}
export function feeText(list:FeeList) {
  const total=feeTotal(list);
  return ["Day | Attraction | Fee", ...list.rows.map(r=>[r.day,r.name,feeLabel(r)].join(" | ")),total.label+" — "+total.value].join("\n");
}

// A public snippet can prefill a draft only if it names one unambiguous unit.
// It can never set a catalogue price or change the total on its own.
export function draftRate(text:string) {
  if(/\b(?:discount|child(?:ren)?|student|senior|package|family|guide|transfer|from|starting|minimum|up to|per group|extra|supplement|donation)\b|[%–—]/i.test(text))return null;
  const amounts=text.match(/\d+(?:[.,]\d+)?/g);
  if(amounts?.length!==1 || !/\bper (?:person|adult|visitor)\b/i.test(text))return null;
  const pattern=/(EUR|USD|GBP|TRY|RSD|MKD|BAM|ALL|CHF|PLN|BGN|€|£)\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*(EUR|USD|GBP|TRY|RSD|MKD|BAM|ALL|CHF|PLN|BGN|€|£)/;
  const hit=pattern.exec(text);
  if(!hit)return null;
  const raw=hit[1]||hit[4],amount=(hit[2]||hit[3]).replace(",",".");
  if(!cents(amount))return null;
  return {currency:raw==="€"?"EUR":raw==="£"?"GBP":raw,amount};
}
