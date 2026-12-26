import { itineraryDays } from "@/lib/epoch-ai/hotelStayCities";
import { massDay } from "@/lib/epoch-ai/hotelChurchPlan";

export const modules = [
  ["hotels","Hotels","hotelItems"],
  ["mass","Churches & Mass","massItems"],
  ["transport","Coaches & transfers","transportItems"],
  ["meals","Restaurants & meals","restaurantItems"],
  ["visits","Entrances & visits","ticketItems"],
  ["guides","Local guides & TM services","guideItems"],
  ["trains","Rail","trainItems"],
  ["flights","Flights","flightItems"],
  ["documents","Documents","documentItems"],
  ["emergency","Emergency contacts","emergencyItems"],
  ["finance","Supplier payments","paymentItems"],
] as const;
export type Module = typeof modules[number][0];
export const documents = ["Tour brochure","Flyer","Tour voucher","Fact sheet","Tour Manager operation sheet",
  "Passport list","Rooming list","Luggage tags","Name badges","Welcome letter","Final itinerary","Supplier contact sheet"];
export const iso = (d?: Date|null) => d?.toISOString().slice(0,10) ?? "";
export const formatDay = (date:string) => date ? new Date(date+"T12:00:00Z").toLocaleDateString("en-GB",
  {day:"numeric",month:"short",year:"numeric",timeZone:"UTC"}) : "Date pending";
export function field(record:unknown,key:string) {
  if(!record || typeof record!=="object" || Array.isArray(record)) return "";
  const value=(record as Record<string,unknown>)[key];
  return typeof value==="string"?value.trim():"";
}
export function items(value:unknown) {
  if(!Array.isArray(value)) return [];
  return value.flatMap(raw=>{
    const name=field(raw,"name"), date=field(raw,"date"), location=field(raw,"location");
    if(![name,date,location,field(raw,"notes"),field(raw,"contactName"),field(raw,"contactInfo")].some(Boolean))return [];
    return [{name:name||"Unnamed item",date,location,confirmed:Boolean(name)&&raw.confirmed===true}];
  });
}
export function dailyRows(value:unknown) {
  if(!Array.isArray(value))return [];
  return value.map(r=>["dayNumber","date","title","departureTime","program","mass","lunch","dinner","hotel"]
    .map(k=>field(r,k))).filter(row=>row.slice(1).some(Boolean));
}
export function safeBrochure(url:string|null) {
  if(!url||Array.from(url).some(c=>c.charCodeAt(0)<32)||/[\\\s]/.test(url))return null;
  if(/^\/(?!\/)/.test(url))return url;
  try{const u=new URL(url);return u.protocol==="https:"&&!u.username&&!u.password?u.href:null;}catch{return null;}
}
export function programme(text:string,duration:number,start:string) {
  const source=text.replace(/^ {0,3}#{1,6}[ \t]+/gm,"").replace(/\*\*/g,"");
  const days=itineraryDays(source);
  const valid=days.length>0&&duration===days.length&&days.every((d,i)=>d.day===i+1);
  const dates=valid&&start?itineraryDays(source,start):days;
  const rows=days.map(({day,heading,block,date},i)=>{
    const when=dates[i].date||"";
    const line=heading+" "+block;
    const mentions=[
      [/\b(hotel|overnight|check-in)\b/i,"Hotels"],
      [/\b(mass|liturgy|eucharist)\b/i,"Mass"],
      [/\b(bus|transfer|coach|drive)\b/i,"Transport"],
      [/\b(dinner|lunch|restaurant|breakfast|meals?)\b/i,"Meals"],
      [/\b(admission|entrance|ticket|museum|interior)\b/i,"Entrances"],
      [/\b(guide|guided)\b/i,"Guide"],
      [/\b(ferry|cruise|train|rail|sailing)\b/i,"Ferry / cruise / rail"],
      [/\b(headsets?|audio)\b/i,"Audio"],
    ] as const;
    return {day,heading,block:block.trim(),date:when,mismatch:Boolean(when&&date&&date!==when),
      tags:mentions.filter(([regex])=>regex.test(line)).map(([,label])=>label),
      calendar:when?massDay(when):undefined};
  });
  return {valid,rows};
}

type Option={id:string;date:Date};
type Group={id:string;departureDateId:string|null;travelStartDateSnapshot:Date|null;departureDateSnapshot:Date|null};
export function resolveScope(scope:string,dates:Option[],groups:Group[]) {
  if(scope==="tour")return {key:scope,start:"",ids:[] as string[],departure:null,booking:null};
  const date=dates.find(d=>"d-"+d.id===scope);
  if(date)return {key:scope,start:iso(date.date),ids:groups.filter(b=>b.departureDateId===date.id).map(b=>b.id),
    departure:date.id,booking:null};
  const group=groups.find(b=>"b-"+b.id===scope&&!b.departureDateId);
  if(!group)return null;
  return {key:scope,start:iso(group.travelStartDateSnapshot??group.departureDateSnapshot),ids:[group.id],departure:null,booking:group.id};
}
// Linked records can have a booking, a departure, a tour, or several of them.
// A conflicting foreign key must never leak into another departure.
export function recordFilter(tourId:string,scope:NonNullable<ReturnType<typeof resolveScope>>) {
  if(scope.key==="tour")return {tourId,departureDateId:null,bookingId:null};
  const OR=[{bookingId:{in:scope.ids},departureDateId:null},
    ...(scope.departure?[{departureDateId:scope.departure,bookingId:null},
      {departureDateId:scope.departure,bookingId:{in:scope.ids}}]:[])];
  return {AND:[{OR:[{tourId},{tourId:null}]},{OR}]};
}
export function rosterStatus(expected:number,records:number,missing:number) {
  if(!expected)return "Check group size";
  const gap=expected-records;
  return [gap>0?gap+" missing pilgrim record"+(gap===1?"":"s"):gap<0?-gap+" extra record"+(gap===-1?"":"s"):"",
    missing?missing+" incomplete record"+(missing===1?"":"s"):""].filter(Boolean).join(" · ")||"Fields present";
}
