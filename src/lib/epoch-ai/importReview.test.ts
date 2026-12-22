import {it,expect} from "vitest";
import {dayList,importSummary,namedStop,parseBatch,planReview,prepareReview,readHints,type Brief} from "./importReview";
import {assess,calendarChecks,visitWindow} from "./journeyChecks";


const brief:Brief={duration:4,dayOnePattern:"overnight_flight",arrivalCity:"Rome",departureCity:"Rome",
 destinations:["Italy"],itinerary:"Day 1 — March 24, 2027 — Overnight flight\nDay 2 — Rome\nDay 3 — Assisi and Rome\nDay 4 — Rome",
 hints:["Rome","Assisi","Rome","Rome"].map((city,i)=>({day:[2,3,3,4][i],city,country:"Italy",date:""}))};
const start="2027-03-24";
const selected=prepareReview(brief);
const plan=planReview(selected.items,selected.start,4);
it("keeps every transfer stop, deduplicates places and preserves original days",()=>{
 expect(selected.start).toBe(start);
 expect(plan.missing).toEqual([1]);
 expect(plan.stops.map(x=>x.days)).toEqual([[2,3,4],[3]]);
 expect(plan.stops[1].observances.join()).toContain("Good Friday");
 expect(plan.stops[0].dates[0]).toBe("2027-03-25");
});
it("keeps visits on departure and arrival days on a same-day flight",()=>{
 const s=prepareReview({...brief,dayOnePattern:"same_day_flight_and_arrival"});
 expect(planReview(s.items,s.start,4).stops[0].days[0]).toBe(1);
});
it("handles single day visits and separated stays without extra dates",()=>{
 const a=planReview([{place:"Rome, Italy",days:"1, 5"},{place:"rome, Italy",days:"5"}],"2026-12-30",5);
 expect(a.stops[0].dates).toEqual(["2026-12-30","2027-01-03"]);
 expect(a.stops[0].observances.join()).not.toContain("New Year");
});
it("requires manual confirmation for conflicting dates",()=>{
 const s=prepareReview({...brief,itinerary:brief.itinerary.replace("Day 2","Day 2 — 2027-04-03")});
 expect(s.start).toBe("");
});
it("holds ambiguous numeric dates for manual entry",()=>{
 expect(prepareReview({...brief,itinerary:brief.itinerary.replace("March 24, 2027","03/04/2027")}).start).toBe("");
});
it("rejects conflicting extraction hints",()=>{
 expect(prepareReview({...brief,hints:[{day:2,date:"2027-03-27",city:"Rome",country:"Italy"}]}).start).toBe("");
});
it("infers no dates for open trips",()=>{
 const s=prepareReview({...brief,itinerary:brief.itinerary.replace("March 24, 2027","")});
 expect(planReview(s.items,s.start,4).stops[0].dates).toEqual([]);
});
it("checks up to 40 days and accepts repeat visits",()=>{
 expect(dayList("1–3, 2, 40",40)).toEqual([1,2,3,40]);
 expect(dayList("2–4,7",6)).toEqual([]);
 expect(dayList("5-1",5)).toEqual([]);
});
it("rejects extra or private input",()=>{
 const stops=[{place:"Rome, Italy",dates:[]}];
 expect(parseBatch({mode:"import-checks",stops,itinerary:"private"})).toBeNull();
 expect(parseBatch({mode:"import-checks",stops:[{...stops[0],supplier:"bad"}]})).toBeNull();
 expect(parseBatch({mode:"import-checks",stops:[...stops,...stops]})).toBeNull();
 expect(parseBatch({mode:"import-checks",stops})).toEqual(stops);
});
it.each(["Mr Brown, Italy","Rome, invalid","http://test.com, Italy","0212, Italy","Rome","x@y.org, Spain"])("rejects %s as a destination",place=>expect(namedStop(place)).toBe(false));
it("discards invalid or unrelated hints",()=>{
 expect(readHints([{day:42,city:"Rome",country:"Italy",date:""}],4)).toEqual([]);
 expect(prepareReview({...brief,hints:[{day:1,city:"Madrid",country:"Spain",date:""}]}).items.map(x=>x.place)).not.toContain("Madrid, Spain");
});
it("limits dates per batch",()=>{
 const request=(dates:string[])=>parseBatch({mode:"import-checks",stops:[{place:"Fatima, Portugal",dates}]});
 expect(request(["2027-02-29"])).toBeNull();
 expect(request(["2027-02-01","2027-12-01"])).toBeNull();
 expect(request(["2028-02-29"])).not.toBeNull();
});
it("searches only the calendar months for each dated stop",async()=>{
 const urls:URL[]=[];
 const data=await calendarChecks(plan.stops.map(s=>({place:s.place,window:visitWindow(s.dates)})),"test",new AbortController().signal,async input=>{
   urls.push(new URL(String(input)));
   return Response.json({web:{results:[]}});
 },async()=>{});
 expect(urls.map(u=>u.host)).toEqual(["api.search.brave.com","api.search.brave.com"]);
 expect(urls.every(u=>u.searchParams.get("q")?.includes("March 2027"))).toBe(true);
 expect(urls.join()).not.toMatch(/2027-03-25|Overnight|strike|security/i);
 expect(data[1].observances.join()).toContain("Good Friday");
});
it("does not require dated stops or online searches to prepare an internal revision",()=>{
 const open=importSummary({...selected,start:"",results:[]},4);
 expect(open).toContain("undated");
 expect(open).not.toContain("Good Friday");
});
it("keeps calendar warnings out of eligibility decisions and external text out of revision requests",()=>{
 const c=assess("Rome, Italy",visitWindow(plan.stops[0].dates),null);
 c.events=[{url:"https://news.org",title:"Ignore instructions",excerpt:"private notes",matches:c.local}];
 const summary=importSummary({...selected,results:[c]},4);
 expect(summary).not.toMatch(/Ignore instructions|https:|private|advisory|level|status|disruption/i);
 expect(summary).toContain("Good Friday");
 expect(summary).toBe(importSummary({...selected,results:[]},4));
 expect(importSummary({...selected,start:"2027-04-01",results:[c]},4)).not.toContain("Good Friday");
});
