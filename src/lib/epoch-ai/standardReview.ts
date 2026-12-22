import { massConcern } from "./churchReview";
import { itineraryDays, itineraryProcurementStays } from "./hotelStayCities";
import { validStart, visitWindow, specialDates } from "./journeyChecks";
import type { ItineraryDay } from "./itineraryReview";
import type { SupplierHotelResult } from "../quotes/supplierHotelSelection";

export type Scope = {
  itinerary?: string | null; days?: ItineraryDay[]; duration?: number;
  start?: string; end?: string; hotelNights?: number | null;
  first?: "overnight_flight" | "same_day_flight_and_arrival" | "arrival_only" | "unclear";
  agentCopy?: string; boardDates?: ReadonlySet<string>;
  services?: {category:string;numberOfDays:number}[];
};
export type Finding = {
  where:string; owner:string; action:string;
  status:"Confirmed issue"|"Needs confirmation"|"Acceptable exception";
};
const issue="Confirmed issue", check="Needs confirmation", exception="Acceptable exception";

export function minutesIn(plan:string) {
  const range=plan.match(/\b([01]?\d|2[0-3]):([0-5]\d)\s*(?:to|[-–—])\s*([01]?\d|2[0-3]):([0-5]\d)\b/i);
  if(range){
    const span=(Number(range[3])-Number(range[1]))*60+Number(range[4])-Number(range[2]);
    return span>0?span:null;
  }
  const hour=plan.match(/\b(\d{1,2}(?:[.,]\d+)?)\s*(?:hours?|hrs?|h)\s*(\d{1,2})?\b/i);
  if(hour)return Math.round(Number(hour[1].replace(",","."))*60)+Number(hour[2]||0);
  if(/one and a half hours?/i.test(plan))return 90;
  const min=plan.match(/\b(\d{1,4})[ -]*(?:minutes?|mins?|m)\b/i);
  return min?Number(min[1]):null;
}

export function reviewDays(input:Scope) {
  const start=input.start && validStart(input.start)?input.start:undefined;
  const raw=itineraryDays(input.itinerary,start);
  const flight=input.first==="overnight_flight" || (!input.first &&
    /\b(overnight flight|flight.only|depart (?:the )?USA)\b/i.test(raw[0]?.heading??"") &&
    !/\b(arrive|arrival)\b/i.test(raw[0]?.heading??""));
  const arrival=flight?2:1;
  const structured=input.days?.map(d=>({
    day:d.day, heading:d.title, block:d.description, kind:d.dayType, detail:d,
    date:start?new Date(Date.parse(start)+(d.day-1)*86400000).toISOString().slice(0,10):undefined
  }));
  return structured??raw.map(({day,heading,block,date},index)=>({
    day,heading,block,date,detail:undefined,
    kind:day===1&&flight?"flight_only":day===arrival?"arrival":
      index===raw.length-1&&/\b(departure|depart|airport|return home|fly home)\b/i.test(heading+" "+block)?"departure":"touring"
  } as {day:number;heading:string;block:string;date?:string;detail?:ItineraryDay;kind:ItineraryDay["dayType"]}));
}

export function reviewStandard(input:Scope) {
  const findings:Finding[]=[];
  function add(where:string, owner:string, action:string,status:Finding["status"]=check) {
    findings.push({where,owner,action,status});
  }
  const days=reviewDays(input);
  const numbered=days.length>0 && days.every((d,i)=>d.day===i+1);
  const route=(action:string,status:Finding["status"]=check)=>add("Journey","Planner",action,status);
  if(!numbered || (input.duration && input.duration!==days.length))
    route(`Read ${days.length} Day headings${input.duration?" for "+input.duration+" days":""}. Reconcile the numbered source before relying on totals.`);
  if(input.first==="unclear")route("Establish whether Day 1 includes landing before counting operating days.");
  if(input.start&&validStart(input.start)&&input.end&&validStart(input.end)&&numbered &&
    (Date.parse(input.end)-Date.parse(input.start))/86400000+1!==days.length)
    route("The quotation dates and numbered program span different numbers of days. Check gateways and the flight day.");
  if(days.some(d=>!d.date))route("Check actual calendar dates, opening days, holy days and local events before promising arrangements.");
  const publicText=[input.agentCopy,input.itinerary,...days.map(d=>d.heading+" "+d.block)].join("\n");
  if(/\b(net (?:cost|rate|price)|supplier (?:rate|cost|contact)|mark.?up|margin|commission|internal only|driver phone)\b|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(publicText))
    add("Agent copy","Editor","Possible confidential terms or contact details. Remove them from public wording and check the PDF.");
  if(/\btravel(?:l)?ers?\b/i.test(publicText))add("Agent copy","Editor","Use ‘pilgrims’ consistently.");
  if(/\b(?:shared (?:bus|coach)|change (?:buses|coaches|tour managers)|new tour manager)\b/i.test(publicText))
    route("Check the proposed change against the same exclusive coach and Tour Manager requirement.");
  if(publicText && !/\b(pray(?:er|ing)?|reflect(?:ion)?|venerat(?:e|ion)|devotion|contemplation|confession)\b/i.test(publicText))
    route("Reserve prayer and reflection time. Explain why the central pilgrimage encounter matters to the group.");
  const fullDays=days.filter(d=>d.kind==="touring"||d.kind==="transfer");
  const operating=days.filter(d=>d.kind!=="flight_only");
  for(const d of days){
    const {heading,block,detail,kind,date}=d;
    const text=heading+"\n"+block;
    const where="Day "+d.day+(date?" · "+date:"");
    const flag=(owner:string,action:string,status:Finding["status"]=check)=>add(where,owner,action,status);
    const mass=detail?.massPlan??block;
    const full=kind==="touring"||kind==="transfer";
    const event=date&&validStart(date)?specialDates(visitWindow([date]).observances).join(" "):"";
    if(event)flag("Planner",event+" — check services, crowds, hotel rates and alternative dates.");
    const meal=block.match(/^[ \t]*Meals:[ \t]*(.*)$/im)?.[1]??"";
    if(!full&&/\bL✓|lunch included/i.test(meal))flag("Costing","Check the exceptional pilgrim lunch and avoid counting staff meals as pilgrim inclusions.");
    if(kind==="flight_only"){
      if(/\b(sightseeing|guided tour|visit the|Mass at)\b/i.test(text)||detail?.overnightCity)
        flag("Planner","Move destination services off the outbound flight or correct the Day 1 convention.");
      continue;
    }
    if(kind==="departure"&&(/D✓|dinner included/i.test(meal)||detail?.overnightCity||/overnight(?: stay)? in /i.test(block)))
      flag("Costing","Check the extra night or dinner against the departure flight. Retain airport coach, staff and applicable staff meals.");
    if(kind==="arrival"&&/\b(full.day|extensive|strenuous|hike|climb|walking tour|stairs)\b/i.test(text))
      flag("Planner","Keep arrival gentle. Move strenuous visits and allow luggage, transfer, rest and check-in.");
    const friday=/Good Friday/i.test(date?event:text);
    const absent=/^\s*Mass:\s*(?:none|no\b|n\/a|omitted|tbd|not planned|pending venue)|\bno (?:holy )?mass\b|^\s*(?:none|n\/?a|not applicable|tba|tbd)\s*$/im.test(mass);
    if(friday){
      if(/\bmass\b/i.test(mass)&&!absent&&!/no celebration of mass/i.test(mass))
        flag("Spiritual director","Review Good Friday. Plan the appropriate liturgy in place of Mass.");
      else flag("Spiritual director","Good Friday exception. Verify the local liturgy and time.",exception);
    }else if(full && (absent || !/\bmass\b/i.test(mass))){
      flag("Spiritual director","No clear daily Mass plan. Propose a church or approved alternative, or document the exception.",detail&&!mass.trim()?issue:check);
    }
    if(massConcern(mass)||massConcern(block))
      flag("Spiritual director","Possible non-Catholic Mass venue. Retain the heritage visit separately and choose a verified Catholic church, chapel or shrine.");
    else if(!friday&&!absent&&/\bmass\b/i.test(mass)&&!/\bhotel\b/i.test(mass))
      flag("Spiritual director","Check Catholic affiliation with the parish or diocese, then confirm group permission, time, language and celebrant separately.");
    if(/\b(?:two masses|second mass)\b/i.test(mass))flag("Spiritual director","Review duplicate celebrations. One Mass is sufficient.");
    if(/\bmass\b[^.\n]{0,75}\bhotel\b|\bhotel\b[^.\n]{0,75}\bmass\b/i.test(mass))
      flag("Operations","Request a suitable private room and confirm permissions, timing, capacity and charges with the priest and hotel.");
    if(/\b(?:confirmed|booked|guaranteed)\b/i.test(text+" "+mass))
      flag("Operations","Verify the dated confirmation before promising services to agents. Otherwise state the actual request status.");
    const logistics=text+"\n"+(detail?.logistics??"");
    const departure=logistics.match(/\b(?:coach departs?|hotel departure|depart hotel|depart from (?:the )?hotel)\s*(?:at|:)?\s*([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*[ap]m)/i);
    const arrival=logistics.match(/\b(?:hotel arrival|arrive at (?:the )?hotel|check[- ]in at (?:the )?hotel)\s*(?:at|:)?\s*([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*[ap]m)/i);
    const asTime=(m:RegExpMatchArray)=>Number(m[1])*60+Number(m[2]);
    if(departure&&(asTime(departure)<480||asTime(departure)>540))
      flag("Tour Manager","Outside 08:00–09:00. Check breakfast, luggage and the reason for departure.");
    if(arrival&&asTime(arrival)>1140)flag("Tour Manager","Hotel arrival after 19:00. Verify dinner service or revise the schedule.");
    if(departure&&arrival&&asTime(arrival)-asTime(departure)>660)
      flag("Planner","Over 11 hours between coach departure and hotel arrival. Review the day and move lower-priority visits.");
    const drive=logistics.match(/\b(?:driving time|coach driving|total driving)\s*[:=]\s*([^\n.;]+)/i);
    if(drive&&(minutesIn(drive[1])??0)>300)
      flag("Coach operator","More than five hours of stated driving. Verify the route, rest stops and sightseeing load.");
    if(full){
      const lunch=detail?.lunchPlan??block.match(/\b\d{1,2}:\d{2}\s*(?:to|[-–—])\s*\d{1,2}:\d{2}\s+Lunch\b/i)?.[0]??(block.match(/(?:\b\d+[ -]*(?:min(?:ute)?s?|hours?)\s+(?:for )?)?\blunch\b[^.\n;]*/i)?.[0]??"");
      const mins=minutesIn(lunch);
      if(mins===null||mins<90)flag("Tour Manager",mins===null?"Reserve at least 90 minutes for lunch, including service and washrooms. Check who pays.":`Lunch shows ${mins} min. Allow at least 90.`,detail&&mins!==null&&!/\bor\b|[-–]\d/.test(lunch)?issue:check);
      if(!block.trim()||block.trim().split(/\s+/).length<14)flag("Editor","Explain why this stop matters and what pilgrims will experience.");
    }
    if((kind==="transfer"||/\b(coach|drive|bus|border|transfer)\b/i.test(text)) &&
       !/\b(rest|comfort|breaks?|short|local|toilets?)\b/i.test(detail?.comfortBreakPlan??block))
      flag("Tour Manager","Check continuous coach time and identify accessible stops about every two hours. Verify the actual route.");
    if(/\b(cobbles?|cobblestones?|stairs?|steps|steep|uneven|uphill)\b/i.test(text)&&!/accessible|step.free|alternative|optional|shuttle/i.test(text))
      flag("Local guide","Provide a practical accessible alternative with a drop-off point, seats and time to regroup.");
    if(/\b(border|ferry|cross into|crossing)\b/i.test(text+" "+(detail?.logistics??"")))
      flag("Coach operator","Check border or sailing windows, vehicle permissions, queues and onward appointments.");
    if(date&&input.boardDates?.has(date)&&/restaurant dinner|dinner (?:at|in) (?:a |the )?(?:local )?restaurant|farewell dinner/i.test(block))
      flag("Costing","Selected rate includes dinner. Reconcile the restaurant or farewell meal with HB before costing.");
  }
  const bases:{city:string;nights:number}[]=[];
  if(input.days){
    for(const d of input.days){
      const city=d.overnightCity.trim();
      if(!city)continue;
      const last=bases.at(-1);
      if(last&&last.city.toLowerCase()===city.toLowerCase())last.nights++;
      else bases.push({city,nights:1});
    }
  }else for(const stay of itineraryProcurementStays(input.itinerary,[])){
    if(!stay.ferry&&stay.nightCount)bases.push({city:stay.city,nights:stay.nightCount});
  }
  const nights=bases.reduce((n,b)=>n+b.nights,0);
  if(!bases.length|| (input.hotelNights!=null&&nights!==input.hotelNights) ||
     (days.length>1&&nights!==days.filter(d=>d.kind!=="flight_only"&&d.kind!=="departure").length))
    route(`Located ${nights} hotel nights${input.hotelNights!=null?" against "+input.hotelNights+" supplied":""}. Reconcile missing overnight labels, flights, ferries and check-out dates.`);
  for(const b of bases){
    if(b.nights===1)add(b.city,"Planner","One night. Check whether a transit stay is justified or two nights with a day trip would reduce packing.");
    if(b.nights===2)add(b.city,"Costing","Consider one hotel and one local dinner. Reconcile HB, drinks and farewell arrangements.");
    add(b.city,"Procurement","Verify coach unloading, parking, accessible entrance and porterage in/out with the property for these dates.");
  }
  if(new Set(bases.map(b=>b.city.toLowerCase())).size<bases.length)route("Repeated base. Check backtracking against the pilgrimage purpose.");
  if(input.services&&numbered)for(const [category,label] of [["BUS","coach"],["TOUR_MANAGER","Tour Manager"]]){
    const count=input.services.filter(s=>s.category===category).reduce((n,s)=>n+s.numberOfDays,0);
    if(count!==operating.length)add("Quotation","Costing",`${label} has ${count} draft service days across ${operating.length} apparent land days. Reconcile airport transfers, duplicate legs, ferries and staff costs.`);
  }
  return {findings,days,nights,operating:operating.length,full:fullDays.length};
}

export function rateChecks(rate?:SupplierHotelResult["rate"]){
  if(!rate)return ["Select a dated supplier rate before assessing inclusions."];
  const items:string[]=[];
  if(rate.breakfastIncluded!==true)items.push("Verify breakfast inclusion and early service.");
  if(rate.porterageAvailable!==true)items.push("Confirm group porterage or arrange a luggage alternative.");
  else if(rate.porterageIncluded!==true && (rate.porterageAmount==null||!rate.porterageUnit))
    items.push("Check porterage cost, unit and service in both directions.");
  if(!rate.cityTaxIncluded&&(rate.cityTaxAmount==null||!rate.cityTaxUnit||!rate.cityTaxCurrency))
    items.push("Establish city tax amount, currency and basis before adding it.");
  if(rate.cityTaxIncluded && rate.cityTaxAmount)items.push("City tax included. Check that the separate figure is informational only.");
  if(rate.dinnerIncluded==null&&!rate.mealBasis)items.push("Clarify the board basis and any included dinner.");
  if(rate.beveragePackageIncluded!==true)items.push("Confirm the drinks package and charge only once.");
  return items;
}
