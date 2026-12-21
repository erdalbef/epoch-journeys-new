import {it,expect} from "vitest";
import {readAdvisory,usAdvice} from "./usTravelAdvisory";
import {assess,eligible,screen,travelWindow,validStart,planningNotes} from "./journeyChecks";

const city="Oria, Verdia";
const html=(n=2,body="",action=["","Exercise normal precautions","Exercise increased caution","Reconsider travel","Do not travel"][n])=>
  "<h2>Travel advisory levels</h2> 4. Do not travel <h2>Travel advisory - Republic of Verdia</h2>"+
  "<h3>Level "+n+" - "+action+"</h3> Date issued: October 2, 2025 - advisory history "+
  "Exercise increased caution in Verdia due to seasonal hazards. Advisory summary "+body+
  " Scroll to review full advisory Level 4 - Do not travel";
const advisory=(n=2,body="")=>readAdvisory("Verdia",html(n,body));
const page=(description:string)=>({web:{results:[{title:"Oria city news",url:"https://news.org/story",description}]}});
const news=page("Oria local transport services open this week");
const w=travelWindow(undefined,5);
const dates=travelWindow("2027-03-25",6);
const event=page("Oria March 2027 feast and festival");
const noWait=async()=>{};
const ctrl=()=>new AbortController().signal;
const res=()=>new Response(html(),{headers:{"content-type":"text/html"}});
it.each([1,2,3,4])("extracts current level %i without legend or history",n=>{
  const a=advisory(n);
  expect(a?.issued).toBe("October 2, 2025");
  expect(a?.level).toBe(n);
  expect(eligible(assess(city,w,a,[news]))).toBe(n<3);
});
it("handles a numerical regional badge after the level",()=>{
  expect(readAdvisory("Verdia",html(3).replace("Date issued","4 Date issued"))?.level).toBe(3);
});
it("requires a current country heading, date and matching wording",()=>{
  expect(readAdvisory("Otherland",html())).toBeNull();
  expect(readAdvisory("Verdia",html(1,"","Do not travel"))).toBeNull();
  expect(readAdvisory("Verdia",html().replace("October 2","February 31"))).toBeNull();
  expect(readAdvisory("Verdia","<title>unavailable</title>")).toBeNull();
});
it.each(["Some areas have increased risk","Unrest (U)","Level: 4 - Do not travel","Risks in specific areas"])("holds even at level one for %s",body=>{
  expect(assess(city,w,advisory(1,body),[news]).status).toBe("hold");
});
it("no fallback for a missing U.S. advisory",()=>{
  expect(assess(city,w,null,[news]).status).toBe("incomplete");
});
it("holds for recent local unrest",()=>{
  expect(assess(city,w,advisory(),[page("Oria demonstrations today")]).status).toBe("hold");
});
it("does not infer clearance from missing coverage or an unspecified city",()=>{
  expect(eligible(assess(city,w,advisory(),[null]))).toBe(false);
  expect(eligible(assess("Verdia",w,advisory(),[page("Verdia city hall")]))).toBe(false);
});
it("validates Gregorian dates",()=>{
  expect(validStart("2028-02-29")).toBe(true);
  expect(validStart("2027-02-29")).toBe(false);
  expect(()=>travelWindow("2027-13-02",4)).toThrow();
});
it("excludes outbound flight day across the year boundary",()=>{
  const a=travelWindow("2026-12-31",4,true);
  expect(a.local).toEqual(["2027-01-01","2027-01-02","2027-01-03"]);
  expect(a.observances.join(" ")).not.toContain("New Year’s Eve");
});
it("marks Holy Week and the Easter weekend",()=>{
  expect(dates.observances.join(" ")).toContain("2027-03-26 · Good Friday");
  expect(dates.observances.join(" ")).toContain("2027-03-28 · Easter Sunday");
});
it("requires local calendar leads in the right month and year",()=>{
  expect(eligible(assess(city,dates,advisory(),[news,page("Oria feast May 2027")]))).toBe(false);
  expect(eligible(assess(city,dates,advisory(),[news,page("Oria feast March 2026")]))).toBe(false);
  const a=assess(city,dates,advisory(),[news,event]);
  expect(eligible(a)).toBe(true);
  expect(planningNotes(a)).toContain("Oria March 2027");
  expect(planningNotes(a)).not.toContain("https:");
});
it("holds when a local calendar or U.S. check is missing",async()=>{
  const [a]=await screen([{place:city,window:dates}],"demo",ctrl(),async()=>Response.json(news),noWait);
  expect(eligible(a)).toBe(false);
});
it("isolates provider keys and never follows supplied URLs",async()=>{
  const calls:string[]=[];
  const [a]=await screen([{place:city,window:dates}],"demo",ctrl(),async (arg,init)=>{
    const u=new URL(String(arg));calls.push(u.host);
    if(init?.redirect!=="error"||init?.cache!=="no-store")throw Error("policy");
    if(u.host==="travel.state.gov"){
      if(new Headers(init.headers).has("X-Subscription-Token")||!u.href.endsWith("/verdia.html"))throw Error("key");
      return res();
    }
    return Response.json(u.searchParams.get("freshness")==="pw"?news:event);
  },noWait);
  expect(eligible(a)).toBe(true);
  expect(calls).toEqual(["travel.state.gov","api.search.brave.com","api.search.brave.com"]);
});
it("does not submit any more searches after rate limit",async()=>{
  let calls=0;
  await screen([{place:city,window:dates}],"demo",ctrl(),async (url)=>{
    if(String(url).includes("travel.state.gov"))return res();
    calls++;return new Response(null,{status:429});
  },noWait);
  expect(calls).toBe(1);
});
it("rejects non-HTML, oversized and redirect responses",async()=>{
  for(const r of [Response.json({}),new Response("A".repeat(1500001),{headers:{"content-type":"text/html"}}),Response.redirect("https://news.org/")])
    expect(await usAdvice(city,ctrl(),async()=>r)).toBeNull();
});
it("cancellation makes no requests",async()=>{
  const c=new AbortController();c.abort();let calls=0;
  await screen([{place:city,window:w}],"demo",c.signal,async()=>{calls++;return res();},noWait);
  expect(calls).toBe(0);
});
