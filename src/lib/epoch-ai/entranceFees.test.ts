import {afterEach,beforeEach,expect,it,vi} from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { POST as chat } from "@/app/api/admin/epoch-ai/chat/route";
import { POST } from "@/app/api/admin/epoch-ai/entrance-fees/route";
import EntranceFeeTable from "@/components/admin/epoch-ai/EntranceFeeTable";
import {extractFees,scheduled,resolveFee} from "./entranceFeeServer";
import {draftRate,feeQuestion,wantsFees,bookingUrl,bookingLabel,feeTotal,feeLabel,publicUrl,visitKey,type FeeRow} from "./entranceFees";

const m=vi.hoisted(()=>({access:vi.fn(),session:vi.fn(),rate:vi.fn(),fetch:vi.fn(),tour:vi.fn(),
  lookup:vi.fn(),create:vi.fn(),update:vi.fn(),tx:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/db",()=>({db:{
  tour:{findUnique:m.tour},attractionEntranceFee:{findMany:m.lookup},$transaction:m.tx,
}}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("next-auth",()=>({getServerSession:m.session}));
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:m.access}));
vi.mock("@/lib/epoch-ai/aiRateLimit",()=>({checkEpochAiRateLimit:m.rate}));
vi.mock("@/lib/epoch-ai/finance/accountingMonthContext",()=>({findAccountingMonths:vi.fn(),loadAccountingMonthContext:vi.fn()}));
vi.mock("@/lib/epoch-ai/finance/financeDocumentInput",()=>({FinanceDocumentInputError:class extends Error{},loadSavedFinanceDocument:vi.fn()}));
vi.mock("@/lib/epoch-ai/documentText",()=>({readAiAttachment:vi.fn()}));
const origin="https://admin.invalid",updatedAt=new Date("2026-12-23T01:00:00Z");
const booking="https://museum.org/group-tickets";
const visit={name:"St. Sophia",city:"Ohrid",country:"North Macedonia"};
const v={day:2,...visit};
const selected={duration:2,itinerary:"Day 1 Arrival\nTransfer only.\nDay 2 Ohrid\nVisit St. Sophia. Views of Kaneo from the water.",updatedAt,destinations:[visit.country]};
const tour={days:[{day:1,text:"Transfer only."},{day:2,text:selected.itinerary.split("Day 2")[1]}],countries:selected.destinations,version:updatedAt.toISOString()};
const record={...visit,lookupKey:visitKey(v),id:"cat",currency:"EUR",isActive:true,admissionFee:"4.10",notes:"private record\n"+bookingLabel+booking,updatedAt};
const proposal={action:"approve",visit,tourId:"tour",tourVersion:tour.version,day:2,version:"",amount:"4.10",currency:"EUR",booking,source:"",approved:true};
const search={action:"search",visit,tourId:"tour",tourVersion:tour.version,day:2};
const pending=resolveFee(v,[]),priced=resolveFee(v,[record]);
function send(data:object=proposal,from=origin){
  return POST(new Request(origin+"/api/admin/epoch-ai/entrance-fees",{method:"POST",headers:{origin:from,"Content-Type":"application/json"},body:JSON.stringify(data)}));
}
function ask(){
  const f=new FormData(); f.set("message",feeQuestion);f.set("contextType","tour");f.set("contextId","tour");
  return chat(new Request(origin+"/api/admin/epoch-ai/chat",{method:"POST",body:f,headers:{origin}}));
}
const response=(visits:unknown[])=>JSON.stringify({days:[{day:1,visits:[]},{day:2,visits}]});
beforeEach(()=>{
  vi.resetAllMocks();vi.stubGlobal("fetch",m.fetch);vi.stubEnv("NEXTAUTH_URL",origin);
  vi.stubEnv("OPENAI_API_KEY","simulated");vi.stubEnv("BRAVE_SEARCH_API_KEY","simulated");
  m.session.mockResolvedValue({user:{id:"staff-1"}});m.rate.mockResolvedValue({allowed:true});
  m.tour.mockResolvedValue(selected);m.lookup.mockResolvedValue([]);
  m.tx.mockImplementation(run=>run({tour:{findUnique:m.tour},attractionEntranceFee:{findMany:m.lookup,create:m.create,update:m.update}}));
  m.create.mockImplementation(({data})=>({...data,id:"cat",updatedAt}));
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it.each([feeQuestion,"Which visits require entrance fees?","admissions","paid sites","Online booking and entry prices"])("uses short fee mode for %s",q=>expect(wantsFees(q)).toBe(true));
it.each(["Review all tour services","Admission fees and local guides","Explain entrance fees","restaurants"])("preserves other requests %s",q=>expect(wantsFees(q)).toBe(false));
it("requires an exact day and deduplicates repeated admissions",()=>{
  const r=extractFees(response([visit,visit,{...visit,name:"Kaneo"},{...visit,name:"Invented"}]),tour);
  expect(r).toEqual({visits:[v],incomplete:true});
  expect(extractFees(JSON.stringify({days:[{day:2,visits:[visit]}]}),tour)).toBeNull();
});
it("blocks model supplied prices and links",()=>{
  expect(extractFees(response([{...visit,amount:"99",booking}]),tour)).toBeNull();
});
it("excludes a panorama, water view or optional visit",()=>{
  expect(scheduled("Panoramic tour of Sarajevo including the National Museum.","National Museum")).toBe(false);
  expect(scheduled("Views of St. John at Kaneo from the boat.","St. John at Kaneo")).toBe(false);
  expect(scheduled("Optional visit to St. Sophia.","St. Sophia")).toBe(false);
  expect(scheduled("Visit the Monastery of St. Naum.","Monastery of St. Naum")).toBe(true);
});
it("uses integer hundredths, separates currencies and distinguishes free from unknown",()=>{
  const total=(rows:FeeRow[])=>feeTotal({rows,incomplete:false});
  expect(total([{...priced,amount:"0.10"},{...priced,amount:"0.20"}])).toEqual({label:"Total per person",value:"EUR 0.30"});
  expect(total([priced,{...priced,currency:"USD"},pending])).toEqual({label:"Subtotal per person",value:"EUR 4.10 + USD 4.10 · 1 pending"});
  expect(total([pending]).value).toBe("1 pending");
  expect(feeLabel({...priced,amount:"0"})).toBe("Free");
  expect(feeLabel(pending)).toBe("Pending");
  expect(feeTotal({rows:[priced],incomplete:true}).label).toBe("Subtotal per person");
});
it("suppresses inactive, uncertain and duplicate matches",()=>{
  expect(resolveFee(v,[{...record,isActive:false}]).state).toBe("review");
  expect(resolveFee(v,[record,record]).amount).toBeNull();
  expect(resolveFee({...v,city:""},[record]).booking).toBe("");
  expect(resolveFee(v,[{...record,city:"Rome",country:"Italy"}]).state).toBe("new");
});
it.each(["http://museum.org","javascript:alert(1)","https://127.0.0.1","https://private.local","https://foo:pass@museum.org","https://museum.org/login","https://museum.org/?token=secret","https://museum.org/?url=bad"])("refuses unsafe or private URL %#",url=>expect(publicUrl(url)).toBe(""));
it("only shows an explicit approved public booking URL",()=>{
  expect(bookingUrl("Price at "+booking)).toBe("");
  expect(bookingUrl(record.notes)).toBe(booking);
  expect(publicUrl(booking+"?lang=en")).toBe(booking+"?lang=en");
});
it("renders just the three columns, total and working external link",()=>{
  const html=renderToStaticMarkup(createElement(EntranceFeeTable,{list:{rows:[priced],incomplete:false},tourId:"tour",tourVersion:tour.version,onSaved:vi.fn()}));
  expect(html.match(/<th[ >]/g)).toHaveLength(4);
  for(const s of ["Day","Attraction","Fee","Total per person","EUR 4.10","Book online",booking,"noopener noreferrer"])expect(html).toContain(s);
  expect(html).not.toContain("private record");
});
it("prices from the catalogue after extraction and keeps the catalogue out of provider input",async()=>{
  m.lookup.mockResolvedValue([record]);m.fetch.mockResolvedValue(Response.json({output_text:response([visit])}));
  const result=await (await ask()).json();
  expect(result.fees.rows).toEqual([priced]);expect(result.answer).toContain("EUR 4.10");
  expect(result.answer).not.toContain("Planning review");expect(JSON.stringify(result)).not.toContain("private record");
  const request=JSON.parse(m.fetch.mock.calls[0][1].body);
  expect(request.text.format.strict).toBe(true);expect(JSON.stringify(request)).not.toContain(booking);
  expect(m.tx).not.toHaveBeenCalled();
});
it("discards partial provider answers",async()=>{
  m.fetch.mockResolvedValue(Response.json({status:"incomplete",output_text:response([visit])}));
  expect((await ask()).status).toBe(502);expect(m.lookup).not.toHaveBeenCalled();
});
it("only searches public names, never writes or automatically follows links",async()=>{
  m.fetch.mockResolvedValue(Response.json({web:{results:[{url:booking,title:"Tickets"},{url:"javascript:bad",title:"Bad"}]}}));
  const result=await (await send(search)).json();expect(result.leads).toHaveLength(1);
  expect(m.fetch).toHaveBeenCalledOnce();expect(m.fetch.mock.calls[0][0]).not.toContain("Transfer");
  expect(m.tx).not.toHaveBeenCalled();
});
it("rejects unapproved or unrelated writes, stale tours and wrong origins",async()=>{
  expect((await send({...proposal,approved:false})).status).toBe(400);
  expect((await send({...proposal,day:1})).status).toBe(409);
  expect((await send({...proposal,tourVersion:new Date(0).toISOString()})).status).toBe(409);
  expect((await send(proposal,"https://other.invalid")).status).toBe(403);
  expect((await send({...proposal,booking:"http://bad.org"})).status).toBe(400);
  expect(m.tx).not.toHaveBeenCalled();
});
it("enforces admin access before lookup, research or approval",async()=>{
  m.access.mockImplementation(()=>new Response("",{status:403}));
  for(const input of [proposal,search])expect((await send(input)).status).toBe(403);
  expect(m.tour).not.toHaveBeenCalled();expect(m.tx).not.toHaveBeenCalled();expect(m.fetch).not.toHaveBeenCalled();
});
it("saves only approved values and records who approved the visit",async()=>{
  const result=await (await send()).json();expect(result.row.booking).toBe(booking);
  expect(m.create).toHaveBeenCalledOnce();
  const {data}=m.create.mock.calls[0][0];
  expect(data.lookupKey).toBe(visitKey(v));expect(data.notes).toContain("staff-1");expect(data.notes).toContain("day 2");
  expect(m.update).not.toHaveBeenCalled();expect(m.fetch).not.toHaveBeenCalled();
});
it("preserves zero and permits link-only registration without charging zero",async()=>{
  expect((await (await send({...proposal,amount:"0",booking:""})).json()).row.amount).toBe("0");
  expect((await (await send({...proposal,amount:""})).json()).row.amount).toBeNull();
});
it("prevents duplicates, stale approval and overwrites",async()=>{
  m.lookup.mockResolvedValue([record]);
  expect((await send()).status).toBe(409);
  expect((await send({...proposal,version:tour.version})).status).toBe(409);
  expect((await send({...proposal,amount:"",version:tour.version})).status).toBe(409);
  expect(m.update).not.toHaveBeenCalled();expect(m.create).not.toHaveBeenCalled();
});
it("fills a missing link without replacing a saved rate or notes",async()=>{
  m.lookup.mockResolvedValue([{...record,notes:"Old note"}]);m.update.mockResolvedValue(record);
  expect((await send({...proposal,amount:"",version:tour.version})).status).toBe(200);
  const arg=m.update.mock.calls[0][0];expect(arg.where.updatedAt).toEqual(updatedAt);
  expect(arg.data.notes).toContain("Old note");expect(arg.data).not.toHaveProperty("currency");expect(arg.data).not.toHaveProperty("admissionFee");
});
it("handles simultaneous registration without retrying the write",async()=>{
  m.create.mockRejectedValue({code:"P2002"});
  expect((await send()).status).toBe(409);expect(m.create).toHaveBeenCalledOnce();
});

it("only offers clear per-person rates as drafts",()=>{
  expect(draftRate("Admission €5,50 per person")).toEqual({amount:"5.50",currency:"EUR"});
  expect(draftRate("Ticket 500 RSD per adult")).toEqual({amount:"500",currency:"RSD"});
  for(const unclear of ["EUR 3 per group","€5 per adult or €2 per child","from €3 per person","EUR 5.50","Guide €20 per person","1,500 RSD per person"])
    expect(draftRate(unclear)).toBeNull();
});
it("does not write or charge a search when rate limited",async()=>{
  m.rate.mockResolvedValue({allowed:false});
  expect((await send(search)).status).toBe(429);
  expect(m.tx).not.toHaveBeenCalled();expect(m.fetch).not.toHaveBeenCalled();
});
it("leaves room for existing notes and never silently truncates them",async()=>{
  m.lookup.mockResolvedValue([{...record,notes:"x".repeat(1990)}]);
  expect((await send({...proposal,version:tour.version,amount:""})).status).toBe(400);
  expect(m.update).not.toHaveBeenCalled();
});

it.each([
  ["Cathedral of St. Tryphon","Celebrate Sunday Mass at the Cathedral of St. Tryphon, the seat of the Catholic Diocese of Kotor."],
  ["Basilica of Our Lady of Good Counsel","Celebrate Mass at the Basilica of Our Lady of Good Counsel, Albania's national Marian shrine."],
  ["Cathedral of the Sacred Heart of Jesus","Celebrate Mass at the Cathedral of the Sacred Heart of Jesus before departure."],
  ["St. Francis Church","Attend Mass at St. Francis Church and visit the City Museum."],
])("does not charge admission for Mass alone at %s",(name,text)=>expect(scheduled(text,name)).toBe(false));

it.each([
  ["St. Paul's Cathedral","Celebrate Mass at St. Paul's Cathedral and visit the cathedral, whose artwork recalls St. John Paul II and Mother Teresa."],
  ["Church of St. Sava","Continue to the Church of St. Sava and enjoy a panoramic tour of the historic centre."],
  ["Plaosnik","Continue to explore Ohrid's Christian heritage, including St. Sophia, Plaosnik and the remains of the early-Christian basilica."],
  ["City Museum","Attend Mass at St. Francis Church and visit the City Museum."],
  ["City Museum","Take a panoramic drive through the old town and then visit the City Museum."],
])("retains the separate visit to %s",(name,text)=>expect(scheduled(text,name)).toBe(true));

it("does not mark intentional omissions as missing, but flags names absent from the day",()=>{
  const excluded={...visit,name:"Cathedral"};
  const fixture={...tour,days:[tour.days[0],{day:2,text:"Celebrate Mass at the Cathedral. Visit St. Sophia."}]};
  expect(extractFees(response([excluded,visit]),fixture)).toEqual({visits:[v],incomplete:false});
  expect(extractFees(response([{...visit,name:"Other museum"},visit]),fixture)).toEqual({visits:[v],incomplete:true});
});
