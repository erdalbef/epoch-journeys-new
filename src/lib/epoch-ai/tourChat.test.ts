import { itineraryDates } from "./itineraryDates";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import { GET } from "@/app/api/admin/epoch-ai/context/route";
import { POST } from "@/app/api/admin/epoch-ai/chat/route";
import { mealChecks,serviceCounts } from "./tourOperations";
import { needsServiceReview,operationsQuestion,savedTourSearch,formatTour,planningAnswer } from "./tourChat";
import { findEpochAiRecords,loadEpochAiContext,isContextType } from "./context";

const m=vi.hoisted(()=>({crm:vi.fn(),access:vi.fn(),findMany:vi.fn(),findUnique:vi.fn(),fetch:vi.fn(),rate:vi.fn(),session:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/db",()=>({db:{supplier:{findMany:m.crm},tour:{findMany:m.findMany,findUnique:m.findUnique}}}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("next-auth",()=>({getServerSession:m.session}));
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:m.access}));
vi.mock("@/lib/epoch-ai/aiRateLimit",()=>({checkEpochAiRateLimit:m.rate}));
vi.mock("@/lib/epoch-ai/finance/accountingMonthContext",()=>({findAccountingMonths:vi.fn(),loadAccountingMonthContext:vi.fn()}));
vi.mock("@/lib/epoch-ai/finance/financeDocumentInput",()=>({FinanceDocumentInputError:class extends Error{},loadSavedFinanceDocument:vi.fn()}));
vi.mock("@/lib/epoch-ai/documentText",()=>({readAiAttachment:async()=>({kind:"text",fileName:"quote.docx",content:"Cruise only"})}));

const sample={id:"tour-12",title:"Christian Balkans",tourCode:"B27",duration:13,destinations:["Kotor","Ohrid"],
  updatedAt:new Date("2026-12-20T12:00:00Z"),itinerary:"Day 3 Kotor\nCathedral visit\nDay 7 Ohrid\nKaneo from the boat",
  overviewItinerary:"Short outline",inclusions:["Boat ride"],exclusions:["Lunch"],privatePricing:"private-rate",bookings:["private-pilgrim"]};
const origin="https://admin.invalid";
beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubGlobal("fetch",m.fetch);
  vi.stubEnv("NEXTAUTH_URL",origin);
  vi.stubEnv("OPENAI_API_KEY","simulated");
  m.crm.mockResolvedValue([]);
  m.findMany.mockResolvedValue([sample]);m.findUnique.mockResolvedValue(sample);
  m.session.mockResolvedValue({user:{id:"staff"}});
  m.rate.mockResolvedValue({allowed:true});
  m.fetch.mockResolvedValue(Response.json({output_text:"Check admission."}));
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
function ask(id="tour-12",attach=false,question="Which sites require entrance fees?"){
  const f=new FormData();
  f.set("message",question);f.set("contextType","tour");f.set("contextId",id);
  if(attach)f.set("document",new File(["quote"],"quote.docx"));
  return POST(new Request(origin+"/api/admin/epoch-ai/chat",{method:"POST",body:f,headers:{origin}}));
}
it.each(["tour","supplier","quote","accounting","none"])("supports %s context",k=>expect(isContextType(k)).toBe(true));
it("refuses unrecognized contexts",()=>expect(isContextType("bookings")).toBe(false));
it.each([["Which sites on the Balkan tour require entrance fees?","Balkan"],["Entrance fees for the Balkans itinerary","Balkans"],
  ["Check entrance fees on the tour to Rome","Rome"],["Which visits in this itinerary require entrance fees?",""],
  ["Draft a new Rome itinerary",null],["Explain a museum admission ticket",null]])("suggests a search for %s",(question,expected)=>{
  expect(savedTourSearch(question)).toBe(expected);
});
it("searches without sending any tour to the provider",async()=>{
  const response=await GET(new Request(origin+"/api/admin/epoch-ai/context?type=tour&q=Balkan"));
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const {results}=await response.json();
  expect(results).toEqual([{id:"tour-12",label:"B27 · Christian Balkans",detail:"Unpublished · 13 days · Kotor, Ohrid · Updated 2026-12-20"}]);
  const [{where,select}]=m.findMany.mock.calls[0];
  expect(where.OR).toContainEqual({title:{contains:"Balkan",mode:"insensitive"}});
  expect(select).not.toHaveProperty("itinerary");
  expect(m.findUnique).not.toHaveBeenCalled();expect(m.fetch).not.toHaveBeenCalled();
});
it("returns both matches instead of choosing for staff",async()=>{
  m.crm.mockResolvedValue([]);
  m.findMany.mockResolvedValue([sample,{...sample,id:"tour-13",tourCode:"B28"}]);
  expect((await findEpochAiRecords("tour","Balkan")).map(a=>a.id)).toEqual(["tour-12","tour-13"]);
});
it("rejects unauthorized search and chat",async()=>{
  m.access.mockResolvedValue(new Response("",{status:403}));
  expect((await GET(new Request(origin+"/?type=tour"))).status).toBe(403);
  expect((await ask()).status).toBe(403);
  expect(m.findMany).not.toHaveBeenCalled();expect(m.findUnique).not.toHaveBeenCalled();expect(m.fetch).not.toHaveBeenCalled();
});
it("loads only the chosen tour and excludes private columns",async()=>{
  const result=await loadEpochAiContext("tour",sample.id);
  expect(result).toContain("Kaneo from the boat");expect(result).toContain("Boat ride");expect(result).toContain("Lunch");
  expect(result).not.toContain("private-");
  const [{where,select}]=m.findUnique.mock.calls[0];expect(where).toEqual({id:sample.id});
  expect(Object.keys(select).sort()).toEqual(["destinations","duration","exclusions","inclusions","itinerary","overviewItinerary","title","tourCode"]);
});
it("marks overview and partial sources clearly",()=>{
  expect(formatTour({...sample,itinerary:" "})).toContain("Overview only");
  expect(formatTour({...sample,itinerary:"X".repeat(45000)})).toContain("PARTIAL RECORD");
});
it.each([""," ","x".repeat(129)])("blocks invalid tour id %# before an AI call",async value=>{
  expect((await ask(value)).status).toBe(400);expect(m.fetch).not.toHaveBeenCalled();
});
it("does not answer from memory if a tour has been removed or has no text",async()=>{
  m.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({...sample,itinerary:" ",overviewItinerary:null});
  expect((await ask()).status).toBe(404);expect((await ask()).status).toBe(404);expect(m.fetch).not.toHaveBeenCalled();
});
it("sends the selected itinerary alongside an optional quote and requires evidence",async()=>{
  const response=await ask(sample.id,true);
  expect(response.status).toBe(200);
  const request=JSON.parse(m.fetch.mock.calls[0][1].body);
  expect(request.store).toBe(false);expect(request.instructions).toContain("interior entry");
  expect(request.instructions).toContain("Avoid double counting");
  expect(JSON.stringify(request.input)).toContain("Cathedral visit");
  expect(JSON.stringify(request.input)).toContain("Cruise only");
  expect(JSON.stringify(request.input)).not.toContain("private-");
});
it("does not load records with no context",async()=>{
  expect(await loadEpochAiContext("none","")).toBeNull();
  expect(m.findUnique).not.toHaveBeenCalled();
});

const restaurant={
  type:"RESTAURANT",city:"Belgrade",country:"Serbia",
  services:[{type:"MEAL",city:null,country:null},{type:"MEAL",city:"Belgrade",country:"Serbia"}],
};
const plan={
  ...sample,mealPlan:"Half board",massIncluded:true,referenceGroupSize:30,
  transportationSummary:"Private coach",hotelStandard:"4 star",arrivalCity:"Sarajevo",departureCity:"Belgrade",
  itinerary:"Day 1 Ohrid\nLunch aboard the lake cruise.\nMeals: B✓ L✗ D✓\nDay 2 Belgrade\nFarewell dinner at a local restaurant.",
  hotelProcurementSchedule:{revision:"0dc1733a-51f0-4247-a624-7966b0cebead",
    stays:[{city:"Skopje",country:"North Macedonia",checkIn:"2027-05-15",checkOut:"2027-05-17",massRoom:false,rooms:20,hotelName:"private-hotel"}]},
};
it.each(["restaurants","guides","accommodation","ferries","Mass","transfers","headsets","meals","what else do we need","boat","tickets","porterage","insurance","parking","lunch","dinner","suppliers","bookings"])("recognizes a question about %s",word=>{
  expect(needsServiceReview(word)).toBe(true);
});
it("finds a saved named tour for a service question without hijacking new proposals",()=>{
  expect(savedTourSearch("Which restaurants do we need for the Balkan tour?")).toBe("Balkan");
  expect(savedTourSearch("Do we need local guides for the Balkan itinerary?")).toBe("Balkan");
  expect(savedTourSearch("Create a new itinerary with restaurants in Italy")).toBeNull();
  expect(savedTourSearch(operationsQuestion)).toBe("");
});
it("counts a supplier only once per service in a city",()=>{
  expect(serviceCounts(["Belgrade"],[restaurant])).toEqual([{city:"Belgrade",country:"Serbia",categories:{RESTAURANT:1},services:{MEAL:1}}]);
});
it("uses the service city and separates countries",()=>{
  const remote={...restaurant,city:"Rome",country:"Italy",services:[{type:"MEAL",city:"Belgrade",country:"Serbia"}]};
  const other={...restaurant,country:"United States",services:[]};
  const result=serviceCounts(["Belgrade"],[restaurant,remote,other]);
  expect(result).toHaveLength(2);
  expect(result[0].services.MEAL).toBe(2);
  expect(result[0].categories.RESTAURANT).toBe(1);
});
it("detects a conflict between a boat lunch and an independent meal code",()=>{
  const [flag]=mealChecks([{day:7,heading:"Ohrid",block:"Lunch aboard the lake cruise.\nMeals: B✓ L✗ D✓"}],null);
  expect(flag.day).toBe(7);expect(flag.action).toContain("independent lunch");
});
it("checks included lunches and farewell dinner overlap",()=>{
  const flags=mealChecks([{day:7,heading:"Ohrid",block:"Boat trip with lunch.\nMeals: L✓"},
    {day:12,heading:"Belgrade",block:"Farewell dinner"}],"HB");
  expect(flags[0].action).toContain("second meal");
  expect(flags[1].action).toContain("half-board overlap");
});
it("does not add restaurant obligations for independent lunch or sightseeing only",()=>{
  expect(mealChecks([{day:1,heading:"Arrival",block:"Lunch on own. Visit the Old Town."}],null)).toEqual([]);
});
it("includes scoped service counts while withholding names, contacts, bookings and pricing",async()=>{
  m.findUnique.mockResolvedValue(plan);
  m.crm.mockResolvedValue([{...restaurant,email:"private-email",name:"private-supplier",rates:["private-price"]}]);
  const snapshot=await loadEpochAiContext("tour","tour-12",true);
  expect(snapshot).toContain("independent lunch");
  expect(snapshot).toContain("half-board overlap");
  expect(snapshot).toContain('"MEAL":1');
  expect(snapshot).toContain("Skopje");
  expect(snapshot).not.toContain("private-");
  const {where,select}=m.crm.mock.calls[0][0];
  expect(where.status).toBe("ACTIVE");
  expect(JSON.stringify(where)).toContain("Skopje");
  expect(select.services.where.isActive).toBe(true);
  expect(select).not.toHaveProperty("email");
  expect(select).not.toHaveProperty("name");
  expect(select).not.toHaveProperty("rates");
});
it("separates a failed lookup from no matches",async()=>{
  m.crm.mockRejectedValueOnce(new Error("private-error"));
  const snapshot=await loadEpochAiContext("tour","tour-12",true);
  expect(snapshot).toContain("Coverage unknown");expect(snapshot).not.toContain("private-error");
});
it("does not scan supplier data for unrelated tour questions",async()=>{
  expect(needsServiceReview("Improve the opening story")).toBe(false);
  await loadEpochAiContext("tour",sample.id);
  expect(m.crm).not.toHaveBeenCalled();
});
it("runs the internal service review with the Epoch rules and warns on an incomplete response",async()=>{
  const body=new FormData();
  body.set("message",operationsQuestion);body.set("contextType","tour");body.set("contextId",sample.id);
  m.findUnique.mockResolvedValue(plan);
  m.fetch.mockResolvedValue(Response.json({status:"incomplete",output_text:"Review started"}));
  const response=await POST(new Request(origin+"/api/admin/epoch-ai/chat",{method:"POST",body,headers:{origin}}));
  expect((await response.json()).answer).toContain("Partial review");
  const request=JSON.parse(m.fetch.mock.calls[0][1].body);
  for(const term of ["exclusive private coach","Tour Manager","Local guides","farewell dinner","Catholic","CRM","capacity","headset","porterage","booking"]) {
    expect(request.instructions).toContain(term);
  }
  expect(m.crm).toHaveBeenCalledOnce();
});

it("previews only dates for the selected unpublished itinerary before an AI request",async()=>{
  const itinerary=Array.from({length:13},(_,i)=>"Day "+(i+1)+", May "+(i+7)+", 2027: City\nprivate notes").join("\n");
  m.findUnique.mockResolvedValueOnce({...sample,itinerary});
  const result=await GET(new Request(origin+"/?type=tour&tourDates=tour-12"));
  expect(await result.json()).toEqual({dates:"Itinerary dates · 7 May 2027 – 19 May 2027"});
  expect(result.headers.get("Cache-Control")).toBe("no-store");
  expect(m.findUnique.mock.calls[0][0].where).toEqual({id:sample.id});
  expect(m.fetch).not.toHaveBeenCalled();
  expect(m.crm).not.toHaveBeenCalled();
});
it("requires Admin access even for date previews",async()=>{
  m.access.mockResolvedValue(new Response("",{status:403}));
  expect((await GET(new Request(origin+"/?type=tour&tourDates=tour-12"))).status).toBe(403);
  expect(m.findUnique).not.toHaveBeenCalled();
});
it("rejects missing, unrelated and removed tour ids",async()=>{
  for(const query of ["tour&tourDates=","supplier&tourDates=x","tour&tourDates="+"a".repeat(129)]){
    expect((await GET(new Request(origin+"/?type="+query))).status).toBe(400);
  }
  expect(m.findUnique).not.toHaveBeenCalled();
  m.findUnique.mockResolvedValueOnce(null);
  expect((await GET(new Request(origin+"/?type=tour&tourDates=removed"))).status).toBe(404);
});
it("supports consecutive dated headings across a year boundary",()=>{
  expect(itineraryDates("## Day 1 — 31 Dec 2027\nDay 2: 2028-01-01",2)).toBe("Itinerary dates · 31 Dec 2027 – 1 Jan 2028");
});
it.each(["Day 1: 2027-05-07\nDay 2: 2027-05-09","Day 1: 2027-02-29\nDay 2: 2027-03-01",
  "Day 1: May 7, 2027\nDay 2: City","Day 1: 2027-05-07","Day 1: 2027-05-07\nDay 1: 2027-05-08",
  "Day 1: Hotel deadline May 7, 2027\nDay 2: May 8, 2027"])("does not guess travel dates %#",source=>{
  expect(itineraryDates(source,2)).toContain("unverified");
});
it("detects the actual own-expense legend on a lunch cruise",()=>{
  const block="Meals: B✓ | L* | D✓ (✓ planned included, * own expense, ? review)\nPrivate cruise with lunch aboard.";
  expect(mealChecks([{day:7,heading:"Ohrid",block}],null)[0].action).toContain("independent lunch");
});
it("does not guess what an unexplained asterisk means",()=>{
  expect(mealChecks([{day:7,heading:"Lunch cruise",block:"Meals: B✓ | L* | D✓"}],null)[0].action).toContain("Verify meal codes");
});
it("keeps uncertain lunch separate without changing the saved meal code",()=>{
  const day={day:7,heading:"Lake cruise",block:"Meals: B✓ | L* | D✓ (* own expense)\nLunch aboard."};
  expect(mealChecks([day],null)[0].action).toContain("Leave lunch out of group cost");
  expect(day.block).toContain("L*");
});
it.each(["Lake cruise booked","Farewell dinner arranged","Rooms confirmed only for Kotor","Coach reserved","Guide secured","Hotel guaranteed"])("qualifies unsupported claims: %s",claim=>{
  expect(planningAnswer(claim,false)).not.toContain(claim);
});
it("preserves pending, negative and source-backed wording",()=>{
  const phrase="Not yet confirmed. No booked services. Permissions to be confirmed.";
  expect(planningAnswer(phrase,false)).toContain(phrase);
  expect(planningAnswer("Cruise reserved per attached contract",true)).toBe("Cruise reserved per attached contract");
  expect(planningAnswer("",false)).toBe("");
});
it("applies the planning guard to service answers and includes visit rules",async()=>{
  m.fetch.mockResolvedValueOnce(Response.json({output_text:"Day 7 cruise booked. Day 12 farewell dinner arranged."}));
  const result=await (await ask(sample.id,false,operationsQuestion)).json();
  expect(result.answer).toContain("Planning review only");
  expect(result.answer).not.toContain("cruise booked");
  expect(result.answer).not.toContain("dinner arranged");
  const instructions=JSON.parse(m.fetch.mock.calls[0][1].body).instructions;
  expect(instructions).toContain("No admission line for panoramic drives");
  expect(instructions).toContain("latest Admin clarification");
});
