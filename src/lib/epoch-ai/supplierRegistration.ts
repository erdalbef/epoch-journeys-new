import { z } from "zod";
import type { SupplierType, SupplierServiceType } from "@prisma/client";

export const builtIn = {
  HOTEL: "Hotel", DMC: "DMC", TRANSPORT: "Transport", GUIDE: "Guide",
  TOUR_MANAGER: "Tour manager", RESTAURANT: "Restaurant", CHURCH_SHRINE: "Church / shrine",
  ATTRACTION: "Attraction", TICKET_PROVIDER: "Ticket provider", AIRLINE: "Airline",
  CRUISE: "Cruise", FERRY: "Ferry", RAIL: "Rail", INSURANCE: "Insurance", OTHER: "Other",
} as const satisfies Record<SupplierType, string>;

export const serviceTypes = {
  ACCOMMODATION: "Accommodation", TRANSPORT: "Transport", GUIDE: "Guide",
  TOUR_MANAGER: "Tour manager", MEAL: "Meal", MASS_ARRANGEMENT: "Mass arrangement",
  CHURCH_RESERVATION: "Church reservation", ENTRANCE: "Entrance", TICKET: "Ticket",
  FLIGHT: "Flight", CRUISE: "Cruise", FERRY: "Ferry", RAIL: "Rail",
  INSURANCE: "Insurance", DMC_SERVICE: "DMC service", OTHER: "Other",
} as const satisfies Record<SupplierServiceType, string>;

export const typeKeys = Object.keys(builtIn) as SupplierType[];
export const serviceKeys = Object.keys(serviceTypes) as SupplierServiceType[];
export const defaultService:Record<SupplierType,SupplierServiceType> = {
  HOTEL:"ACCOMMODATION", DMC:"DMC_SERVICE", TRANSPORT:"TRANSPORT", GUIDE:"GUIDE",
  TOUR_MANAGER:"TOUR_MANAGER", RESTAURANT:"MEAL", CHURCH_SHRINE:"CHURCH_RESERVATION",
  ATTRACTION:"ENTRANCE", TICKET_PROVIDER:"TICKET", AIRLINE:"FLIGHT", CRUISE:"CRUISE",
  FERRY:"FERRY", RAIL:"RAIL", INSURANCE:"INSURANCE", OTHER:"OTHER",
};

// Suggestions use the extracted service, never the sender, legal entity or payment beneficiary.
const hints:[RegExp,SupplierType][] = [
  [/\b(hotel|accommodation|room block|lodging)\b/i,"HOTEL"],
  [/\b(tour manager|tour leader)\b/i,"TOUR_MANAGER"],
  [/\b(bus|coach|transfer|transport|shuttle)\b/i,"TRANSPORT"],
  [/\b(local guide|guiding|guide services)\b/i,"GUIDE"],
  [/\b(restaurant|catering)\b/i,"RESTAURANT"],
  [/\b(ferry|ferries)\b/i,"FERRY"], [/\b(cruise)\b/i,"CRUISE"],
  [/\b(train|rail)\b/i,"RAIL"], [/\b(flights?|airline)\b/i,"AIRLINE"],
  [/\binsurance\b/i,"INSURANCE"], [/\bDMC\b/i,"DMC"],
  [/\b(church|shrine|parish)\b/i,"CHURCH_SHRINE"],
  [/\b(museum|attraction)\b/i,"ATTRACTION"], [/\bticket provider\b/i,"TICKET_PROVIDER"],
];
export const suggestedCategories:[RegExp,string,"OPERATIONS"|"ADMINISTRATION"][] = [
  [/\b(accounting|accountancy|bookkeeping|tax advisory)\b/i,"Accounting","ADMINISTRATION"],
  [/\b(virtual office|registered office|office space)\b/i,"Office services","ADMINISTRATION"],
  [/\b(legal advice|legal services|lawyer)\b/i,"Legal services","ADMINISTRATION"],
  [/\b(software|hosting|cloud subscription)\b/i,"Technology","ADMINISTRATION"],
  [/\b(headsets?|whisper systems?|audio equipment|audio guides?)\b/i,"Audio equipment","OPERATIONS"],
  [/\b(printing|luggage tags|name badges)\b/i,"Printing","OPERATIONS"],
  [/\b(flowers|florist|floral)\b/i,"Floral services","OPERATIONS"],
];

export function suggest(service:string) {
  const candidates=hints.filter(([test])=>test.test(service));
  const extras=suggestedCategories.filter(([test])=>test.test(service));
  if (extras.length+candidates.length!==1) return {type:"OTHER" as const,category:"",purpose:"" as const};
  if (extras.length) return {type:"OTHER" as const,category:extras[0][1],purpose:extras[0][2]};
  return {type:candidates[0][1],category:"",purpose:"OPERATIONS" as const};
}

export const keyOf=(value?:string|null)=>(value??"").normalize("NFKD")
  .toLowerCase().replaceAll("ı","i").replaceAll("ß","ss").replaceAll("ς","σ")
  .replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}]/gu,"");
const printable=(max:number)=>z.string().trim().max(max).refine(s=>!/[\p{Cc}\p{Cf}]/u.test(s));
const named=(max:number)=>printable(max).refine(s=>!!keyOf(s));
export const serviceSchema=z.object({name:named(180),type:z.enum(serviceKeys)}).strict();
export const purposes={OPERATIONS:"Pilgrimage operations",ADMINISTRATION:"Company administration",BOTH:"Both"} as const;
export const purposeKeys=["OPERATIONS","ADMINISTRATION","BOTH"] as const;
const reserved=new Set([...typeKeys,...Object.values(builtIn),"Church","Shrine","Tour managers","Airlines",
  "Railway","Transport services","Travel insurance","Tour guides","Ferries","Churches"].flatMap(s=>[keyOf(s),keyOf(s)+"s"]));
export const validCategory=(name:string)=>!!keyOf(name)&&!reserved.has(keyOf(name));
export const registration=z.object({
  name:named(180),city:printable(100),country:printable(100),
  type:z.enum(typeKeys),services:z.array(serviceSchema).min(1).max(20),
  source:z.enum(["MANUAL","IMPORT","AI_TEXT","AI_DOCUMENT","AI_RESEARCH"]),purpose:z.enum(purposeKeys),
  category:printable(80),categoryId:z.string().regex(/^[a-zA-Z0-9_-]{0,100}$/),
}).strict().refine(d=>(!d.category&&!d.categoryId)||(d.type==="OTHER"&&validCategory(d.category)))
  .refine(d=>new Set(d.services.map(s=>keyOf(s.name))).size===d.services.length);
export type Registration=z.infer<typeof registration>;
export type Identity={name:string;legalName?:string|null;city?:string|null;country?:string|null;code?:string|null};
export type Match={id:string;name:string;type:SupplierType;city:string|null;country:string|null;status:string};
export function sameIdentity(a:Identity,b:Identity){
  if(keyOf(a.code)&&keyOf(a.code)===keyOf(b.code))return true;
  if(keyOf(a.country)&&keyOf(b.country)&&keyOf(a.country)!==keyOf(b.country))return false;
  if(keyOf(a.city)&&keyOf(b.city)&&keyOf(a.city)!==keyOf(b.city))return false;
  const names=[keyOf(a.name),keyOf(a.legalName)].filter(Boolean);
  return names.includes(keyOf(b.name))||names.includes(keyOf(b.legalName));
}

/** Explicit requests only. Questions about suppliers stay in general chat. */
export function supplierCommand(text:string){
  return /^(?:please\s+)?(?:add|create|register|prepare)\s+(?:(?:a|the|this)\s+)?(?:new\s+)?supplier(?:\s+record)?(?:\s|:|$)/i.test(text.trim())
    || /^(?:please\s+)?(?:add|register)\s+.{2,160}\s+(?:to|in|as)\s+(?:the\s+|a\s+)?(?:supplier crm|(?:new )?supplier)(?:\s|[.,:]|$)/i.test(text.trim());
}
