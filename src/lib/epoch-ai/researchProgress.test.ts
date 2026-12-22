import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/admin/epoch-ai/itinerary/route";
import { readResearch, researchMedia } from "./researchProgress";
import { assess, travelWindow } from "./journeyChecks";

const gates=vi.hoisted(()=>({access:vi.fn(),limit:vi.fn()}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("next-auth",()=>({getServerSession:async()=>({user:{id:"offline-admin"}})}));
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:gates.access}));
vi.mock("@/lib/rate-limit",()=>({checkRateLimit:gates.limit}));

const city="Jerusalem, Israel";
const brief={mode:"research",screening:true,start:"2027-03-25",destination:city,theme:"Biblical roots",
  duration:4,flightConvention:"arrival_day1",group:30,month:0};
const site="Church of the Holy Sepulchre";
const draft={
  journeyOverview:"A pilgrimage through the events of Holy Week in Jerusalem, Israel.",
  days:["arrival","touring","touring","departure"].map((dayType,i)=>({
    day:i+1,dayType,title:i===1?site:"Jerusalem pilgrimage",description:"Take time for prayer and rest with the group.",
    overnightCity:i===3?"":"Jerusalem",overnight:i===3?"":"Jerusalem",massPlan:i===1?"Good Friday liturgy only":"Check local liturgy",
    lunchPlan:"90 minutes",comfortBreakPlan:"Local visits",logistics:"Verify access",
  })),
  reviewNotes:["Review the warning before use."],
  plan:{purpose:"Holy Week in Jerusalem",tradeoff:"A short visit",experience:"Silent prayer",services:"Local guide",
    verify:"Review restrictions",visits:[{site,day:2,sourceId:"S1",reason:"Good Friday prayer"}]},
};
const page=(url:string,title:string,description:string)=>({web:{results:[{url,title,description}]}});
const pages=[
  page("https://news.org/city","Jerusalem news","Jerusalem traffic"),
  page("https://city.org/dates","Jerusalem March 2027","Easter processions"),
  page("https://church.org/visit",site,"Jerusalem Catholic shrine"),
  page("https://city.org/bus","Jerusalem transport","Tourism and access"),
];
const ai=vi.fn();
let searches=0,official=0,empty=false;
beforeEach(()=>{
  vi.useFakeTimers();
  vi.stubEnv("BRAVE_SEARCH_API_KEY","offline-brave");
  vi.stubEnv("OPENAI_API_KEY","offline-model");
  vi.spyOn(console,"warn").mockImplementation(()=>{});
  vi.spyOn(console,"error").mockImplementation(()=>{});
  gates.limit.mockReturnValue({allowed:true});
  gates.access.mockResolvedValue(null);
  searches=official=0;
  empty=false;
  ai.mockResolvedValue(Response.json({status:"completed",output_text:JSON.stringify(draft)}));
  vi.stubGlobal("fetch",vi.fn(async(url:string,init:RequestInit)=>{
    const host=new URL(url).hostname;
    if(host==="travel.state.gov"){
      official++;
      if(official===1)return new Response(null,{status:404});
      // Synthetic advisory for this test only.
      return new Response("<table><tr><td>Israel</td><td>Level 3 - Reconsider travel</td><td>Test</td><td>1/1/2025</td></tr></table>",{headers:{"content-type":"text/html"}});
    }
    if(host==="api.search.brave.com"){
      const row=pages[searches++];
      return Response.json(empty?{}:row??{});
    }
    if(host==="api.openai.com")return ai(init);
    throw Error("Unexpected network target");
  }));
});
afterEach(()=>{
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});
function post(accept=researchMedia,origin="https://www.epochjourneys.com",body:unknown=brief){
  return POST(new Request("https://www.epochjourneys.com/api/admin/epoch-ai/itinerary",{
    method:"POST",headers:{origin,accept,"Content-Type":"application/json"},body:JSON.stringify(body)}));
}
async function run(accept=researchMedia){
  const events:Parameters<Parameters<typeof readResearch>[1]>[0][]=[];
  const pending=post(accept).then(r=>readResearch(r,e=>events.push(e)));
  await vi.advanceTimersByTimeAsync(60_000);
  return {...await pending,events};
}
it("shows Jerusalem checks and redacted sources while AI is still pending, then reviews the four days",async()=>{
  let finish!:(r:Response)=>void;
  ai.mockImplementationOnce(()=>new Promise<Response>(resolve=>{finish=resolve;}));
  const seen:string[]=[];
  const pending=post().then(r=>readResearch(r,e=>seen.push(e.kind)));
  await vi.advanceTimersByTimeAsync(2000);
  expect(seen).toEqual(["check"]);
  expect(ai).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(38_000);
  expect(seen).toEqual(["check","sources"]);
  expect(ai).toHaveBeenCalledOnce();
  expect(ai.mock.calls[0][0].signal.aborted).toBe(false);
  expect(ai.mock.calls[0][0].body).toContain("Good Friday");
  finish(Response.json({output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(draft)}]}]}));
  const {ok,result}=await pending;
  expect(ok).toBe(true);
  expect([official,searches]).toEqual([2,6]);
  expect(result.check?.status).toBe("hold");
  expect(result.check?.observances.join()).toContain("Good Friday");
  expect(result.review?.hotelNights).toBe(3);
  expect(result.review?.blocking).toEqual([]);
  expect(result.review?.cautions.join()).toContain("Admin assessment required");
  expect(result.draft?.days).toHaveLength(4);
  expect(result.study?.sources[0]).not.toHaveProperty("excerpt");
});
it.each([
  ["limit",()=>new Response(null,{status:429}),"quota"],
  ["invalid output",()=>Response.json({output_text:"{"}),"incomplete"],
  ["incomplete",()=>Response.json({status:"incomplete",output_text:JSON.stringify(draft)}),"stopped"],
  ["wrong length",()=>Response.json({output_text:JSON.stringify({...draft,days:draft.days.slice(1)})}),"day sequence"],
  ["bad source",()=>Response.json({output_text:JSON.stringify(draft).replace("S1","S9")}),"originality"],
  ["network failure",()=>{throw Error("private provider message");},"Unable"],
  ["timeout",(options:RequestInit)=>new Promise((_,reject)=>options.signal?.addEventListener("abort",()=>reject(new DOMException("timeout","AbortError")))),"timed out"],
] as const)("preserves both results on %s with no retry",async(_,reply,reason)=>{
  ai.mockImplementationOnce(reply);
  const {events,ok,result}=await run();
  expect(ok).toBe(false);
  expect(events.map(e=>e.kind)).toEqual(["check","sources"]);
  expect(result.error).toContain(reason);
  expect(result.draft).toBeUndefined();
  expect(JSON.stringify([events,result])).not.toMatch(/private provider|offline-brave|offline-model/);
  expect(ai).toHaveBeenCalledOnce();
});
it("returns research gaps without paying for generation when leads are insufficient",async()=>{
  empty=true;
  const {events,ok,result}=await run();
  expect(ok).toBe(false);
  expect(events[0].kind).toBe("check");
  expect(result.evidence?.gaps.length).toBeGreaterThan(0);
  expect(ai).not.toHaveBeenCalled();
});
it("still supports the JSON client",async()=>{
  const {events,ok,result}=await run("application/json");
  expect(ok).toBe(true);
  expect(events).toEqual([]);
  expect(result.draft?.days).toHaveLength(4);
});
it("rejects unauthorized, untrusted, invalid and rate-limited requests before research",async()=>{
  gates.access.mockResolvedValueOnce(Response.json({error:"denied"},{status:401}));
  expect((await post()).status).toBe(401);
  expect((await post(researchMedia,"https://untrusted.example")).status).toBe(403);
  expect((await post(researchMedia,undefined,{...brief,screening:false})).status).toBe(400);
  gates.limit.mockReturnValueOnce({allowed:true}).mockReturnValueOnce({allowed:false});
  const blocked=await post();
  expect(blocked.status).toBe(429);
  expect((await readResearch(blocked,vi.fn())).ok).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
});
it("stops before any additional searches if the client leaves after screening",async()=>{
  const pending=post();
  await vi.advanceTimersByTimeAsync(1500);
  await (await pending).body?.cancel();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(searches).toBe(2);
  expect(ai).not.toHaveBeenCalled();
});
it.each(["", "broken\n", '{"kind":"result"',"<html>500</html>\n"])("retains the check on a cut or unreadable stream %j",async tail=>{
  const check=assess(city,travelWindow(brief.start,4),null,[]);
  const bytes=new TextEncoder().encode(JSON.stringify({kind:"check",check})+"\n"+tail);
  const cut=bytes.indexOf(0xe2)+1;
  expect(cut).toBeGreaterThan(0);
  const body=new ReadableStream({start(c){c.enqueue(bytes.slice(0,cut));c.enqueue(bytes.slice(cut));c.close();}});
  const seen=vi.fn();
  await expect(readResearch(new Response(body,{headers:{"content-type":researchMedia}}),seen)).rejects.toThrow();
  expect(seen).toHaveBeenCalledWith({kind:"check",check});
});
