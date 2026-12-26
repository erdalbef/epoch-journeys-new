import { z } from "zod";
import { hotelOfferFields, hotelOfferTerms, manualHotelOfferStay } from "./receivedHotelOffer";

export const metadata = {
  supplierName: "Supplier or property", city: "City", sender: "Sender email",
  subject: "Title or subject", reference: "Quote or contract reference", messageId: "Email message ID",
  received: "Source date", service: "Service, group and scope", start: "Service starts", end: "Service ends",
  validFrom: "Valid from", validTo: "Valid until", currency: "Currency (3 letters)",
  rates: "Rates, units, quantities and inclusions", taxes: "Taxes, fees and exclusions",
  cancellationDate: "Cancellation deadline", releaseDate: "Release deadline",
};
export const labels = { ...metadata, ...hotelOfferFields };
export type Field = keyof typeof labels;
export const fields = Object.keys(labels) as Field[];
export const hotelOnly = ["availability","doubleTwin","single","triple","halfBoard","beverages","cityTax","porterage"] as const;
export const dates = ["received","start","end","validFrom","validTo","cancellationDate","releaseDate"];
export const empty = Object.fromEntries(fields.map(key => [key,""])) as Record<Field,string>;
export const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
export const staySchema = z.object({ tourId:id, stay:manualHotelOfferStay }).strict();
export type ImportStay = z.infer<typeof staySchema>;
const day = z.iso.date().or(z.literal(""));
const money = z.string().regex(/^(?:\d{1,10}(?:\.\d{1,2})?)?$/);
export const paymentLine = z.object({
  kind:z.enum(["DEPOSIT","INSTALLMENT","FINAL_BALANCE","OTHER"]), date:day, amount:money,
  percent:z.string().regex(/^(?:\d{1,3}(?:\.\d{1,4})?)?$/).refine(s=>Number(s)<=100),
  wording:z.string().trim().max(500),
}).strict();
export const kinds = ["OFFER","CONTRACT","AMENDMENT"] as const;
const strings = Object.fromEntries(fields.map(k => [k,z.string().trim().max(2000)])) as Record<Field,z.ZodString>;
export const draftSchema = z.object({
  ...strings, kind:z.enum([...kinds,""]), payments:z.array(paymentLine).max(40)
}).strict().superRefine((d,ctx)=>{
  function issue(key:string,message:string){ ctx.addIssue({code:"custom",path:[key],message}); }
  for (const key of fields) {
    if(dates.includes(key) && !day.safeParse(d[key]).success) issue(key,"Check "+labels[key]+".");
    if(d[key].includes("\u0000")) issue(key,"Remove invalid characters.");
  }
  if(d.sender && !z.email().safeParse(d.sender))issue("sender","Check the sender email.");
  if(d.currency && !/^[A-Z]{3}$/.test(d.currency))issue("currency","Use a three-letter currency code.");
  if(d.start && d.end && d.start>d.end)issue("end","Check service dates.");
  if(d.validFrom && d.validTo && d.validFrom>d.validTo)issue("validTo","Check validity dates.");
  if(d.subject.length>300 || d.reference.length>500 || d.messageId.length>500)issue("subject","Shorten the title or reference.");
  if(d.payments.reduce((total,p)=>total+Math.round(Number(p.percent)*10000),0)>1000000)
    issue("payments","The payment schedule exceeds 100%. Check the basis and record conditional charges in the terms.");
  for(const p of d.payments) {
    if(p.amount && p.percent)issue("payments","Choose either amount or percent. Keep the original wording below.");
    if((p.amount && Number(p.amount)<=0)||(p.percent && Number(p.percent)<=0)) issue("payments","Use positive payment amounts or percentages.");
    if(!p.wording && !p.date && !p.amount && !p.percent)issue("payments","Complete or remove the empty payment.");
  }
});
export type Draft = z.infer<typeof draftSchema>;
export type SupplierChoice = {id:string;name:string;type:string;city:string|null;country:string|null;status:string};
export type Prior = {
  key:string;title:string;terms:Partial<Record<Field,string>>;payments?:Draft["payments"];
  contractId?:string|null; file?:string; body?:string|null; source?:string; version:number; stamp:string;
};
export function hotelTerms(draft:Draft) {
  return hotelOfferTerms.parse(Object.fromEntries(Object.keys(hotelOfferFields).map(k=>[k,draft[k as Field]])));
}
export function validateImport(d:Draft, hotel:boolean, scope:ImportStay|null, previous?:Prior){
  const result=draftSchema.safeParse(d);
  if(!result.success)return result.error.issues[0].message;
  if(!d.kind || !d.supplierName.trim() || !d.subject.trim() || !d.service.trim() || !d.received)
    return "Confirm the document type, supplier name, title, source date and service.";
  if(d.kind==="AMENDMENT" && !previous?.contractId)return "Select the original contract for this amendment.";
  if(!hotel && hotelOnly.some(k=>d[k]))return "Clear the hotel terms or select the correct hotel.";
  if(scope && (!hotel || d.start!==scope.stay[1] || d.end!==scope.stay[2]))
    return "Check the hotel and stay dates against the selected tour. Use Supplier CRM for a general agreement.";
  if(scope&&d.kind==="OFFER"&&![d.rates,d.doubleTwin,d.single,d.triple].some(rate=>/\d/.test(rate)))
    return "Add the hotel rate email or a priced offer before saving this stay. Conditions alone do not establish a room price.";
  if(d.payments.some(p=>p.amount) && !d.currency)return "Confirm the currency for payment amounts.";
  if(!d.rates && !d.payment && !d.cancellation && !d.other && !d.payments.length && !hotelOnly.some(k=>d[k]))
    return "Record the commercial terms or describe the amendment.";
  return "";
}
export function differences(d:Draft, prior:Prior){
  const keys = fields.filter(k=> !["subject","sender","received","reference","messageId"].includes(k));
  const changes=keys.filter(k=> (prior.terms[k]||"").trim()!==d[k].trim())
    .map(k=>({label:labels[k] as string,before:prior.terms[k]||"",after:d[k]}));
  const summary=(p:Draft["payments"])=>p.map(x=>[x.kind,x.date,x.amount,x.percent && x.percent+"%",x.wording].filter(Boolean).join(" ")).join("\n");
  if(prior.payments && summary(prior.payments)!==summary(d.payments))
    changes.push({label:"Payment schedule",before:summary(prior.payments),after:summary(d.payments)});
  return changes;
}
export function warnings(d:Draft,s:SupplierChoice, today:string) {
  const result:string[]=[];
  const missing:Field[]=["currency","payment","cancellation","validity"];
  if(s.type==="HOTEL")missing.push("single","doubleTwin","cityTax","porterage");
  else missing.push("rates");
  const absent=missing.filter(k=>!d[k]).map(k=>labels[k]);
  if(absent.length)result.push("Check missing details — "+absent.join(", "));
  if(d.supplierName.toLowerCase()!==s.name.toLowerCase() ||
    (s.city && d.city && s.city.toLowerCase()!==d.city.toLowerCase()))result.push("The CRM name or city differs. Verify the supplier identity.");
  if(s.status!=="ACTIVE")result.push("Supplier status is "+s.status+". Importing leaves it unchanged.");
  if(d.payments.some(p=>!p.date || !(p.percent||p.amount)))result.push("Incomplete payments stay in the evidence only.");
  for(const [key,date] of [["Validity",d.validTo],["Cancellation",d.cancellationDate],["Release",d.releaseDate],...d.payments.map(p=>[p.kind,p.date])]){
    if(date && date<=today)result.push(key+" is due today or has passed ("+date+").");
  }
  return result;
}
export function scheduleRows(d:Draft) {
  return d.payments.filter(p=>p.date && (p.amount||p.percent)).map((p,sortOrder)=>({
    paymentType:p.kind, label:p.kind.replaceAll("_"," "), dueDate:new Date(p.date+"T00:00:00Z"),
    amount:p.amount||null,percent:p.percent||null,notes:p.wording||null,warningDays:14,sortOrder,
  }));
}
