import { contains, norm, publicPlace } from "./destinationResearch";
import { itineraryDays, itineraryTravelDates } from "./hotelStayCities";
import { validStart, visitWindow } from "./journeyChecks";
import type { JourneyCheck } from "./journeyChecks";

export type StopHint={day:number;city:string;country:string;date:string};
export type Item={place:string;days:string};
export type Brief={duration:number;itinerary:string;arrivalCity:string;departureCity:string;
  destinations:string[];dayOnePattern:string;hints?:StopHint[]};
export type Stop={place:string;dates:string[]};
export type ReviewState={items:Item[];start:string;results:JourneyCheck[];confirmed:boolean;notes:string[]};

const regions=new Intl.DisplayNames(["en"],{type:"region",fallback:"none"});
const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const countries=new Set(["turkey","czech republic","kosovo","west bank","gaza","vatican city","holy see","bosnia and herzegovina","united states of america"]);
for(const a of alphabet)for(const b of alphabet){
  const name=regions.of(a+b);
  if(name) countries.add(norm(name));
}
function cityOK(city:string){
  return publicPlace(city)&&!city.includes(",")&&city.length<=52&&
    !/\b(?:mrs?|ms|dr|father|fr|reverend|passenger|leader|family|phone|mobile|hotel|guide|group|tour|private|supplier|room|password|address)\b/i.test(city);
}
export function namedStop(place:string){
  const parts=place.split(", ");
  return parts.length===2&&publicPlace(place)&&cityOK(parts[0])&&countries.has(norm(parts[1]));
}
export function readHints(input:unknown,duration:number):StopHint[]{
  if(!Array.isArray(input)||input.length>120)return [];
  const hints:StopHint[]=[];
  for(const x of input){
    if(!x||typeof x!=="object"||!Number.isInteger(x.day)||x.day<1||x.day>duration||
      typeof x.city!=="string"||!cityOK(x.city)||typeof x.country!=="string"||
      typeof x.date!=="string")continue;
    hints.push({day:x.day,city:x.city,country:namedStop(x.city+", "+x.country)?x.country:"",
      date:validStart(x.date)?x.date:""});
  }
  return hints;
}
export function dayList(raw:string,duration:number){
  const seen=new Set<number>();
  if(!raw.trim()||raw.length>180)return [];
  for(const span of raw.split(",")){
    const m=span.trim().match(/^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?$/);
    if(!m)return [];
    const low=Number(m[1]),high=Number(m[2]||m[1]);
    if(low<1||high<low||high>duration)return [];
    for(let i=low;i<=high;i++)seen.add(i);
  }
  return [...seen].sort((a,b)=>a-b);
}
const shifted=(date:string,add:number)=>new Date(Date.parse(date)+add*86400000).toISOString().slice(0,10);
export function prepareReview(b:Brief):ReviewState{
  const notes:string[]=[];
  const days=itineraryDays(b.itinerary);
  const sequence=days.length===b.duration&&days.every((x,i)=>x.day===i+1);
  const dates=itineraryTravelDates(b.itinerary);
  const hints=readHints(b.hints,b.duration).filter(h=>
    contains(b.itinerary,h.city)||b.destinations.some(d=>contains(d,h.city))||
    [b.arrivalCity,b.departureCity].some(c=>contains(c,h.city)));
  const anchors=new Set(hints.filter(x=>x.date).map(x=>shifted(x.date,1-x.day)));
  if(dates&&validStart(dates.startDate))anchors.add(dates.startDate);
  const suspect=days.some(x=>/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/.test(x.heading)||
    (!dates&&/\b20\d\d\b/.test(x.heading)));
  const start=sequence&&!suspect&&anchors.size===1?[...anchors][0]:"";
  if(!sequence)notes.push("Day headings are missing or inconsistent. Compare each stop with the document.");
  if(!start)notes.push(anchors.size>1||suspect?"Conflicting or ambiguous dates. Confirm Day 1 manually before checking events.":"Enter Day 1 for calendar checks. Leave it blank for security searches only.");
  if(b.dayOnePattern==="overnight_flight")notes.push("Day 1 is the outbound flight. Destination arrival normally falls on Day 2. Check connections separately.");
  if(b.dayOnePattern==="unclear")notes.push("Verify whether Day 1 includes arrival.");
  const items=new Map<string,{place:string;days:Set<number>}>();
  const add=(place:string,day:number)=>{
    const key=norm(place);
    if(!items.has(key))items.set(key,{place,days:new Set()});
    if(day>=1&&day<=b.duration)items.get(key)!.days.add(day);
  };
  for(const h of hints){
    add(h.city+(h.country?", "+h.country:""),h.day);
  }
  // Older working copies may lack the new document hints. Use only public fields.
  for(const raw of [b.arrivalCity,b.departureCity,...b.destinations]){
    const place=raw.trim(),city=place.split(", ")[0];
    if(!cityOK(city)||countries.has(norm(city))||(!namedStop(place)&&place!==city))continue;
    const found=[...items.values()].filter(x=>norm(x.place.split(", ")[0])===norm(city));
    if(found.length>1)continue;
    const label=found[0]?.place||place;
    if(!hints.length||!found.length){
      add(label,0);
      for(const d of days)if(contains(d.heading,city)&&!(d.day===1&&b.dayOnePattern==="overnight_flight"))add(label,d.day);
    }
    if(raw===b.arrivalCity&&b.dayOnePattern!=="unclear")add(label,b.dayOnePattern==="overnight_flight"?2:1);
    if(raw===b.departureCity&&!found.length&&!hints.length&&days.some(d=>d.day===b.duration&&contains(d.heading,city)))add(label,b.duration);
  }
  for(const country of b.destinations.filter(c=>countries.has(norm(c)))){
    if(![...items.values()].some(x=>norm(x.place.split(", ")[1]||"")===norm(country)))
      notes.push("Confirm the stops in "+country+" against the original document.");
  }
  const list=[...items.values()].map(x=>({place:x.place,days:[...x.days].sort((a,b)=>a-b).join(", ")}));
  return {items:list.length?list:[{place:"",days:""}],start:start&&validStart(start)?start:"",results:[],confirmed:false,notes};
}
export function planReview(items:Item[],start:string,duration:number){
  const groups=new Map<string,{place:string;days:number[]}>();
  const errors:string[]=[];
  const covered=new Set<number>();
  if(start&&!validStart(start))errors.push("Confirm a valid Day 1 date.");
  for(const [index,item] of items.entries()){
    const place=item.place.trim(),days=dayList(item.days,duration);
    if(!namedStop(place)||!days.length){
      errors.push("Row "+(index+1)+" needs City, Country and valid day numbers.");
      continue;
    }
    const key=norm(place);
    if(!groups.has(key))groups.set(key,{place,days:[]});
    groups.get(key)!.days.push(...days);
    for(const d of days)covered.add(d);
  }
  const missing=Array.from({length:duration},(_,i)=>i+1).filter(x=>!covered.has(x));
  const stops=[...groups.values()].map(x=>{
    const days=[...new Set(x.days)].sort((a,b)=>a-b);
    const dates=start&&validStart(start)?days.map(d=>shifted(start,d-1)):[];
    if(dates.some(d=>!validStart(d)))errors.push("Date outside supported range.");
    return {place:x.place,days,dates,observances:dates.every(validStart)?visitWindow(dates).observances:[]};
  }).sort((a,b)=>a.days[0]-b.days[0]);
  if(!stops.length||stops.length>40)errors.push("Choose between 1 and 40 distinct stops per review.");
  return {stops,missing,errors};
}

// Strict public-only payload. Neither the document nor a draft is accepted by the check endpoint.
export function parseBatch(value:unknown):Stop[]|null{
  if(!value||typeof value!=="object"||Object.keys(value).sort().join(",")!=="mode,stops")return null;
  const data=value as {mode:unknown;stops:unknown};
  if(data.mode!=="import-checks"||!Array.isArray(data.stops)||!data.stops.length||data.stops.length>3)return null;
  const result:Stop[]=[];
  for(const stop of data.stops){
    if(!stop||typeof stop!=="object"||Object.keys(stop).sort().join(",")!=="dates,place"||
      typeof stop.place!=="string"||!namedStop(stop.place)||!Array.isArray(stop.dates)||stop.dates.length>40||
      stop.dates.some((d:unknown)=>typeof d!=="string"||!validStart(d))||
      result.some(s=>norm(s.place)===norm(stop.place)))return null;
    const dates=[...new Set<string>(stop.dates)].sort();
    if(dates.length&&(Date.parse(dates[dates.length-1])-Date.parse(dates[0]))>39*86400000)return null;
    result.push({place:stop.place,dates});
  }
  return result;
}

// Preserve warnings in the internal planning request. No scraped prose, source URLs or names of travellers.
export function importSummary(r:ReviewState,duration:number){
  const plan=planReview(r.items,r.start,duration);
  const result=plan.stops.map(s=>{
    const c=r.results.find(x=>x.place===s.place&&x.local.join()===s.dates.join());
    const snippets=c?.events.map(x=>x.title+" "+x.excerpt).join(" ")??"";
    const topics=["procession","feast","holiday","festival","pilgrimage","marathon","jubilee","closure","strike","concert","Easter","Christmas","Ramadan","Passover"].filter(t=>snippets.toLowerCase().includes(t.toLowerCase()));
    return {place:s.place,days:s.days,possibleEvents:topics,level:c?.advisory?.level??"unknown",status:c?.status??"unchecked",
      disruptions:c?.disruptions.length??0,calendarLeads:c?.events.length??0};
  });
  const reminders=[...new Set(plan.stops.flatMap(s=>s.observances))];
  const data={dayOne:r.start||"undated",missingDays:plan.missing,invalidRows:!!plan.errors.length,reminders,stops:result};
  const summary=JSON.stringify(data);
  if(summary.length<=5400)return summary;
  return JSON.stringify({dayOne:data.dayOne,warning:"Long route. Review dates and details in admin.",
    flags:result.map(s=>[s.place,s.level,s.status])});
}
