import {it,expect,vi,afterEach,beforeEach} from "vitest";
import {POST as one} from "@/app/api/admin/epoch-ai/route-check/route";
import {POST as multi} from "@/app/api/admin/epoch-ai/multi-route-check/route";
import {POST as full} from "@/app/api/admin/epoch-ai/full-route-check/route";
import {POST as mass} from "@/app/api/admin/mass-arrangements/route";
import { assessHereRouteResponse } from "./hereRouteAdapter";

const mock=vi.hoisted(()=>({access:vi.fn(),fetch:vi.fn(),create:vi.fn(),findUnique:vi.fn(),session:vi.fn()}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("next-auth",()=>({getServerSession:mock.session}));
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:mock.access}));
vi.mock("@/lib/rate-limit",()=>({checkRateLimit:()=>({allowed:true})}));
vi.mock("@/lib/db",()=>({db:{supplier:{findUnique:mock.findUnique},massArrangement:{create:mock.create}}}));
const from="Public origin",to="Public destination",day=2;
const batch={day,stops:[from,to]};
const payload={...batch,visitMinutes:null,massMinutes:null,lunchMinutes:null,operationalBufferMinutes:null,fixedAppointments:true};
const section={type:"vehicle",transport:{mode:"privateBus"},summary:{duration:6000,length:70000},notices:[]};
const reply={routes:[{sections:[section]}]};
function request(body:unknown){
  return new Request("https://www.epochjourneys.com/api/admin/",{method:"POST",headers:{origin:"https://www.epochjourneys.com"},body:JSON.stringify(body)});
}
beforeEach(()=>{
  vi.stubEnv("HERE_ROUTING_API_KEY","offline-placeholder");
  mock.access.mockResolvedValue(null);
  mock.session.mockResolvedValue({user:{id:"test",role:"ADMIN"}});
  mock.fetch.mockImplementation(async(url:string)=>Response.json(url.includes("geocode")?{items:[{position:{lat:1,lng:url.includes("origin")?1:2}}]}:reply));
  vi.stubGlobal("fetch",mock.fetch);
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.resetAllMocks();vi.restoreAllMocks();});
it.each([{handle:one,body:{day,from,to}},{handle:multi,body:payload},{handle:full,body:{days:[batch]}}])("uses privateBus with no car fallback $body",async({handle,body})=>{
  const response=await handle(request(body));
  expect(response.status).toBe(200);
  const json=await response.json();
  expect(json.transportMode??json.checkedLeg?.transportMode).toBe("privateBus");
  expect(JSON.stringify(json)).not.toContain("offline-placeholder");
  expect(mock.fetch).toHaveBeenCalledTimes(3);
  const params=new URL(mock.fetch.mock.calls[2][0]).searchParams;
  expect(params.get("transportMode")).toBe("privateBus");
  expect(params.get("departureTime")).toBe("any");
});
it("does not call HERE without authorization",async()=>{
  mock.access.mockResolvedValue(new Response(null,{status:403}));
  expect((await multi(request(payload))).status).toBe(403);
  expect(mock.fetch).not.toHaveBeenCalled();
});
it("does not fall back when private coach routing fails",async()=>{
  vi.spyOn(console,"error").mockImplementation(()=>{});
  mock.fetch.mockImplementation(async(url:string)=>url.includes("geocode")?Response.json({items:[{position:{lat:1,lng:2}}]}):new Response(null,{status:403}));
  expect((await multi(request(payload))).status).toBe(502);
  expect(mock.fetch).toHaveBeenCalledTimes(3);
});
it("checks restrictions above section level",()=>expect(assessHereRouteResponse({...reply,notices:[{severity:"critical"}]}).status).toBe("critical-restriction"));
it.each([{type:"ferry"},{transport:{mode:"car"}}])("rejects %o in coach estimate",patch=>expect(assessHereRouteResponse({routes:[{sections:[{...section,...patch}]}]}).status).toBe("unavailable"));
it("does not save a confirmed Mass without evidence",async()=>{
  expect((await mass(request({status:"CONFIRMED",churchName:"Example Cathedral"}))).status).toBe(400);
  expect(mock.create).not.toHaveBeenCalled();
});
it("denies unauthorized Mass access",async()=>{
  mock.session.mockResolvedValue(null);
  expect((await mass(request({}))).status).toBe(401);
  expect(mock.findUnique).not.toHaveBeenCalled();
});
const source="Diocesan directory reference 12";
const confirmed={venueKind:"church",churchName:"Example parish",supplierId:"c",affiliationReviewed:true,language:"English",
  status:"CONFIRMED",massDate:"2027-05-08",massTime:"17:00",tourId:"t",confirmationReference:"Group confirmation 23",
  reviewedSource:source,reviewedDate:"2026-01-01",liturgicalNotes:"English"};
const venue={name:confirmed.churchName,type:"CHURCH_SHRINE",status:"ACTIVE",notes:"Epoch church profile · Catholic · 2026-01-01 · "+source};
it("rejects changed church evidence before writing",async()=>{
  mock.findUnique.mockResolvedValue(venue);
  expect((await mass(request({...confirmed,reviewedSource:"Earlier parish source"}))).status).toBe(409);
  expect(mock.create).not.toHaveBeenCalled();
});
it("retains reviewed affiliation and confirmation separately in a simulated save",async()=>{
  mock.findUnique.mockResolvedValue(venue);
  mock.create.mockResolvedValue({id:"offline"});
  expect((await mass(request(confirmed))).status).toBe(201);
  const record=mock.create.mock.calls[0][0].data;
  expect(record.liturgicalNotes).toContain(source);
  expect(record.liturgicalNotes).toContain("English");
  expect(record.confirmationReference).toBe(confirmed.confirmationReference);
  expect(mock.fetch).not.toHaveBeenCalled();
});
