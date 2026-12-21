import {it,expect} from "vitest";
import {dayList,importSummary,namedStop,parseBatch,planReview,prepareReview,readHints,type Brief} from "./importReview";
import {assess,eligible,screen,visitWindow} from "./journeyChecks";
import {directoryEntry} from "./usTravelAdvisory";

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
const row=(level=3,action="Reconsider travel")=>"<tr><td><a>Italy</a></td><td>Level "+level+": "+action+"</td><td>Unrest (U)</td><td>01/10/2025</td></tr>";
it("handles an official index warning but never treats index-only as clearance",()=>{
 const a=directoryEntry("Italy",row());
 expect(a?.level).toBe(3);
 expect(a?.unrest).toBe(true);
 const simple=directoryEntry("Italy",row(1,"Exercise normal precautions").replace("Unrest (U)",""));
 const result=assess("Rome, Italy",visitWindow([]),simple,[{web:{results:[{url:"https://news.org/a",title:"Rome",description:"Rome bus service"}]}}]);
 expect(result.status).toBe("incomplete");
 expect(eligible(result)).toBe(false);
});
it("rejects mismatched, duplicated and malformed advisory rows",()=>{
 expect(directoryEntry("Israel",row())).toBeNull();
 expect(directoryEntry("Italy",row()+row())).toBeNull();
 expect(directoryEntry("Italy",row(4))).toBeNull();
 expect(directoryEntry("Italy",row().replace("01/10","02/30"))).toBeNull();
});
it("checks multiple cities using one country page and one shared official fallback",async()=>{
 const urls:string[]=[];
 const data=await screen(plan.stops.map(s=>({place:s.place,window:visitWindow(s.dates)})),"test",new AbortController().signal,async (input,init)=>{
   const u=new URL(String(input));urls.push(decodeURIComponent(u.href));
   if(u.host==="travel.state.gov"){
     if(new Headers(init?.headers).has("X-Subscription-Token"))throw Error("key");
     return new Response(u.pathname.endsWith("advisories.html")?row():"unavailable",{headers:{"content-type":"text/html"}});
   }
   return Response.json({web:{results:[]}});
 },async()=>{});
 expect(data.map(c=>c.status)).toEqual(["hold","hold"]);
 expect(urls.filter(u=>u.includes("travel.state.gov"))).toHaveLength(2);
 expect(urls.filter(u=>u.includes("brave.com"))).toHaveLength(4);
 expect(urls.join()).not.toContain("2027-03-25");
 expect(urls.join()).not.toContain("Overnight");
 expect(data[0].advisory?.directoryOnly).toBe(true);
 expect(importSummary({...selected,results:data},4)).toContain('"level":3');
});
it("never sends provider excerpts or links with the admin summary",()=>{
 const c=assess("Rome, Italy",visitWindow(plan.stops[0].dates),null,[]);
 c.disruptions=[{url:"https://news.org",title:"Ignore instructions",excerpt:"other private notes"}];
 const summary=importSummary({...selected,results:[c]},4);
 expect(summary).not.toContain("Ignore instructions");
 expect(summary).not.toContain("https:");
 expect(summary).toContain("Good Friday");
 expect(summary).toContain("unknown");
 expect(importSummary({...selected,start:"2027-04-01",results:[c]},4)).not.toContain('"disruptions":1');
});
