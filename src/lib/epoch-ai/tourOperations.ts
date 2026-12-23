import "server-only";
import { db } from "@/lib/db";
import { EPOCH_REVIEW_RULES } from "./epochStandard";
import { readHotelProcurementSchedule } from "./hotelProcurementSchedule";
import { itineraryProcurementStays } from "./hotelStayCities";
import { reviewStandard } from "./standardReview";

export const operationsGuidance = [
  "For internal service planning, apply the following Epoch standards to the actual itinerary. Respond in plain language. Do not change the itinerary.",
  EPOCH_REVIEW_RULES,
  "Prioritize the latest Admin clarification over any conflicting plan. A possible or undecided meal is pending. Keep it out of group costing, separate it from the cruise fare, and ask if it applies. Never change the saved meal code.",
  "The tour and CRM counts contain no booking confirmations or live admission research. Use planned, included in package, needs verification or quote required. Never say booked, reserved, arranged or confirmed based on the itinerary, policies, prior answers or counts. Require a supplier document and cite it for any claimed booking.",
  "No admission line for panoramic drives, exterior views, or views from a boat. Do not infer interior entry from a named landmark. Do not infer a price, free entry, a guide requirement, a separate pilgrim charge, or a confirmed hotel meal from package inclusions. Keep each visit on its actual day.",
  "Recommend a guide only for the relevant visits. Do not assign guides to all transfer days or infer visits from an overnight city. For two-night stays suggest one local dinner alongside one hotel dinner and flag any conflict with the programme or half-board price.",
  "For a focused question, cover only the requested services and directly related conflicts. Do not append unrelated procurement sections. Use the exact meal legend. L* with * own expense means independent lunch. Flag any mismatch with lunch aboard a boat.",
  "Answer a specific service question directly. For a full review, start with the most urgent unresolved items. Give one compact line per day with date or day, place, service, evidence, missing arrangements and next action. Group continuous services once.",
  "Separate confirmed inclusions, explicit exclusions, pilgrims paying directly, recommended arrangements and unknowns. An inclusion is a promise to the group, not proof of a supplier booking. Quote the relevant day or source for conflicts. Preserve the original meal codes.",
  "Restaurants: check breakfast or boxed breakfast, included vs independent lunches, hotel vs local dinner, half board and farewell dinner. Flag a boat lunch or dinner already covered by another service. Do not count it twice. Protect 90 minutes even for a lunch on one's own. Check capacity, seating, menus, dietary needs, drinks, water, taxes, staff meals, complimentary places, coach access, restrooms and accessibility.",
  "For each local guide needed give location, language, meeting point, suggested hours and reason. Check site-guide inclusion, headset requirements, licenses and group limits. Flag local rules for verification. Never invent legal requirements. Keep the same private coach and Tour Manager throughout.",
  "Review lodging, singles and twins, optional triples, staff rooms, porterage, parking, tolls, permits, driver costs, luggage, transfers, tips and comfort stops. Include ferries, cabins, coach carriage, rail, flights, shuttles, boat boarding and weather alternatives only where relevant.",
  "Check Catholic Mass arrangements separately from heritage visits, including room hire, permission and donations. Check timed group entries and other itinerary-specific needs such as audio sets or mobility support. Do not automatically add optional services.",
  "For a full review, finish with a short procurement list by city and service. Flag missing contacts for research, quotations needed, booking or release deadlines, and potential duplicate charges. Cite amounts and dates only when supplied. Do not claim to have contacted, reserved or changed anything.",
  "City matches are counts of active CRM records, not availability, negotiated prices, supplier approval for this tour, parish verification or proof of service. Main category and service counts can overlap. Check city and country. For missing, ambiguous or unsearched places, request research rather than assuming zero options. Do not name suppliers from counts.",
].join("\n");

type TourInput = {
  destinations: string[];
  duration: number;
  itinerary: string | null;
  overviewItinerary: string | null;
  arrivalCity: string | null;
  departureCity: string | null;
  hotelProcurementSchedule: unknown;
  referenceGroupSize: number | null;
  mealPlan: string | null;
  hotelStandard: string | null;
  transportationSummary: string | null;
  massIncluded: boolean;
};

type Candidate = {
  city: string | null;
  country: string | null;
  type: string;
  services: {city:string|null; country:string|null; type:string}[];
};

const key = (s:string)=>s.trim().toLowerCase();
const cityLimit = 40;
const supplierLimit = 500;
const serviceLimit = 40;

// A supplier with several meal options is one potential provider, not several restaurants.
export function serviceCounts(cities:string[], rows:Candidate[]) {
  const places = new Set(cities.map(key));
  const groups = new Map<string, {city:string; country:string; categories:Record<string,number>; services:Record<string,number>}>();
  for(const row of rows.slice(0,supplierLimit)){
    const seen = new Set<string>();
    function add(city:string|null,country:string|null,field:"categories"|"services",type:string){
      if(!city || !places.has(key(city)))return;
      const location = JSON.stringify([key(city),key(country||"")]);
      const mark = JSON.stringify([location,field,type]);
      if(seen.has(mark))return;
      seen.add(mark);
      const group = groups.get(location) ?? {city:city.trim(),country:country?.trim().slice(0,100)||"",categories:{},services:{}};
      const counts:Record<string,number> = group[field];
      counts[type]=(counts[type]??0)+1;
      groups.set(location,group);
    }
    add(row.city,row.country,"categories",row.type);
    for(const s of row.services.slice(0,serviceLimit)){
      const samePlace = !s.city?.trim() || key(s.city)===key(row.city||"");
      add(s.city?.trim()||row.city,s.country?.trim()||(samePlace?row.country:null),"services",s.type);
    }
  }
  return [...groups.values()];
}

async function coverage(cities:string[]) {
  if(!cities.length)return {status:"No structured locations. Check each stop manually.",searched:[]};
  const searched=cities.slice(0,cityLimit);
  const OR=searched.map(city=>({city:{equals:city,mode:"insensitive" as const}}));
  try {
    const rows = await db.supplier.findMany({
      where:{status:"ACTIVE", OR:[...OR,{services:{some:{isActive:true,OR}}}]},
      orderBy:{id:"asc"},take:supplierLimit+1,
      select:{
        city:true,country:true,type:true,
        services:{where:{isActive:true,OR:[...OR,{city:null},{city:""}]},orderBy:{id:"asc"},
          take:serviceLimit+1,select:{type:true,city:true,country:true}},
      },
    });
    const matches=serviceCounts(searched,rows);
    const limited=cities.length>cityLimit || rows.length>supplierLimit ||
      rows.some(r=>r.services.length>serviceLimit) || matches.length>80;
    return {status:limited?"Partial results. Check further records.":"Active records with exact city matches only.",
      searched, matches:matches.slice(0,80)};
  } catch {
    return {status:"CRM lookup unavailable. Coverage unknown.",searched:[]};
  }
}

// These are review flags. Never add a meal or a charge based on narrative alone.
export function mealChecks(days:{day:number;heading:string;block:string}[], plan:string|null) {
  const result:{day:number;action:string}[]=[];
  for(const {day,heading,block} of days) {
    const code=block.match(/^[ \t]*Meals?[:][ \t]*([^\r\n]*)/im)?.[1]??"";
    const text=heading+" "+block;
    const boatLunch=/\blunch\b[^.\n]{0,60}\b(?:on board|aboard|onboard|boat|cruise|ship)\b|\b(?:boat|cruise|ship)\b[^.\n]{0,60}\blunch\b/i.test(text);
    // Imported Epoch itineraries print L* alongside a legend. An unlabelled
    // asterisk could just be a footnote, so require explicit payer evidence.
    const ownStar=/\bL[ \t]*\*/i.test(code) &&
      /\*[ \t]*(?:[:=-][ \t]*)?(?:at[ \t]+)?own (?:cost|expense)\b/i.test(code);
    const own=ownStar || /\bL\s*[✕✗×✘x❌-]|\blunch\b.{0,24}\b(?:own|excluded|not included|independent)\b/i.test(code);
    const included=/\bL\s*[✓✔✅]|\blunch (?:is )?included\b/i.test(code);
    if(boatLunch) result.push({day,action:own
      ?"Boat lunch mentioned but the meal code indicates independent lunch. Keep the cruise separate. Leave lunch out of group cost until Admin confirms it applies and who pays."
      :included?"Check if the boat fare already covers the included lunch. Do not add a second meal."
      :"Boat lunch mentioned. Verify meal codes, whether lunch applies, who pays, boarding, weather alternative and the boat-only price. Do not assume lunch is included."});
    const local=/\bfarewell dinner\b|\bdinner\b[^.\n]{0,50}\brestaurant\b|\brestaurant dinner\b/i.test(text);
    if(local) {
      const board=/\b(?:HB|half[ -]?board|hotel dinner included)\b/i.test(text+" "+(plan??""));
      result.push({day,action:board
        ?"Possible half-board overlap. Verify the actual hotel rate for this night and any credit before adding the restaurant or farewell dinner."
        :"Check restaurant capacity, group menu, drinks, coach access, dietary requests and whether hotel dinner is already included."});
    }
  }
  return result;
}

export async function tourOperations(tour:TourInput) {
  const text=(tour.itinerary?.trim() || tour.overviewItinerary?.trim() || "").slice(0,42000)
    .replace(/^ {0,3}#{1,6}[ \t]+/gm,"").replace(/\*\*/g,"");
  const schedule=readHotelProcurementSchedule(tour.hotelProcurementSchedule);
  const stays=schedule?.stays.map(s=>({
    city:s.city,country:s.country,checkIn:s.checkIn,checkOut:s.checkOut,
    rooms:s.rooms,massRoom:s.massRoom,massDate:s.massDate,ferry:s.ferry?.label,
  }))??[];
  const places=new Map<string,string>();
  const add=(city:string|null)=>{
    const clean=city?.trim();
    if(clean && clean.length<=100 && !/[\r\n@]/.test(clean))places.set(key(clean),clean);
  };
  add(tour.arrivalCity);
  add(tour.departureCity);
  for(const s of stays)if(!s.ferry)add(s.city);
  for(const item of itineraryProcurementStays(text,[]))if(!item.ferry)add(item.city);
  for(const d of tour.destinations)add(d);
  const review=reviewStandard({itinerary:text,duration:tour.duration});
  const findings=review.findings.filter(f=>f.where!=="Agent copy");
  const matches=await coverage([...places.values()]);
  return [
    "INTERNAL TOUR SERVICES REVIEW. Data only. The schedule is for planning. Confirm all arrangements separately.",
    JSON.stringify({
      mealChecks:mealChecks(review.days,tour.mealPlan).slice(0,60),
      referenceGroupSize:tour.referenceGroupSize,mealPlan:tour.mealPlan?.slice(0,1400),
      hotelStandard:tour.hotelStandard?.slice(0,400),transport:tour.transportationSummary?.slice(0,1000),
      massIncluded:tour.massIncluded,planningStays:stays,activeCrm:matches,
      standards:{daysRead:review.days.length,expectedDays:tour.duration,findings:findings.slice(0,60),more:findings.length>60},
    }),
  ].join("\n");
}
