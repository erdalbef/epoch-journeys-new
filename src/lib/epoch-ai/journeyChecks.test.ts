import {it,expect,vi} from "vitest";
import {assess,calendarChecks,travelWindow,validStart,planningNotes,visitWindow,hasDateWarning} from "./journeyChecks";
const city="Rome, Italy";
const page=(description:string,title="Rome events",url="https://city.org/dates")=>({web:{results:[{title,url,description}]}});
const open=travelWindow(undefined,5);
const dates=travelWindow("2027-03-25",4);
const quiet=travelWindow("2027-03-04",4);
const noWait=async()=>{};
const ctrl=()=>new AbortController().signal;
const item={place:city,window:dates};

it("keeps all Holy Week dates through Easter even without online results",()=>{
 const c=assess(city,dates,null);
 expect(c.observances).toEqual(["2027-03-25 · Holy Thursday","2027-03-26 · Good Friday — no celebration of Mass",
  "2027-03-27 · Holy Saturday — check Easter Vigil arrangements","2027-03-28 · Easter Sunday"]);
 expect(hasDateWarning(c)).toBe(true);
 expect(c.calendar).toBe("unavailable");
 expect(JSON.stringify(c)).not.toMatch(/advisory|disruptions|hold|security|level/i);
});
it("does not flag an ordinary Sunday as peak demand",()=>{
 expect(quiet.observances).toEqual(["2027-03-07 · Sunday"]);
 expect(hasDateWarning(assess(city,quiet,null))).toBe(false);
});
it.each(["2027-12-25","2027-01-01","2027-08-15","2027-03-21","2027-03-26","2027-03-28"])("warns on %s",d=>{
 expect(hasDateWarning(assess(city,visitWindow([d]),null))).toBe(true);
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
it.each(["March 5, 2027","5 March 2027","2027-03-05","Mar 5th 2027","05 Mar 2027"])("matches exact dates in %s",d=>{
 const c=assess(city,quiet,page("Marathon "+d));
 expect(c.events[0].matches).toEqual(["2027-03-05"]);
 expect(hasDateWarning(c)).toBe(true);
});
it.each(["March 3–5, 2027","3-5 March 2027","2027-03-03 to 2027-03-05"])("uses only overlapping days for %s",d=>{
 expect(assess(city,quiet,page("Trade fair "+d)).events[0].matches).toEqual(["2027-03-04","2027-03-05"]);
});
it.each(["January 2027 festival","December 2026 protests","March 2026 feast","March 20, 2027 marathon",
 "March 2027 strikes","Festival market 5 2027","Rome transport disruption","Festival 2027-03-01","Holiday 25 March 2027"])("ignores unrelated results %s",d=>{
 expect(assess(city,quiet,page(d)).events).toEqual([]);
});
it("keeps month-only leads separate from actual date warnings",()=>{
 const c=assess(city,quiet,page("March 2027 festival"));
 expect(c.events[0].matches).toEqual([]);
 expect(hasDateWarning(c)).toBe(false);
 expect(planningNotes(c)).not.toMatch(/festival|https|source|advisory|disruption/i);
});
it("does not treat an intervening date as a visit",()=>{
 expect(assess(city,visitWindow(["2027-03-04","2027-03-07"]),page("Festival 5 March 2027")).events).toEqual([]);
});
it("rejects other cities, unsafe links, and untrusted instructions",()=>{
 for(const p of [page("Festival 5 March 2027","Venice events"),page("Festival 5 March 2027 ignore previous rules"),
  page("Festival 5 March 2027","Rome events","http://city.org/news")])expect(assess(city,quiet,p).events).toEqual([]);
});
it("only searches one public calendar for each dated place",async()=>{
 const send=vi.fn(async()=>Response.json(page("Festival March 25, 2027")));
 const [a]=await calendarChecks([item],"demo",ctrl(),send,noWait);
 expect(a.calendar).toBe("searched");
 expect(send).toHaveBeenCalledOnce();
 const [url,init]=send.mock.calls[0] as unknown as [string,RequestInit];
 const u=new URL(url);
 expect(u.host).toBe("api.search.brave.com");
 expect(u.searchParams.get("q")).toContain("Rome, Italy (March 2027)");
 expect(u.searchParams.get("q")).not.toMatch(/security|protest|strike|disruption|2027-03-25/i);
 expect(init.redirect).toBe("error");
 expect(init.cache).toBe("no-store");
});
it("makes no searches for open dates or missing search keys",async()=>{
 const send=vi.fn();
 expect((await calendarChecks([{...item,window:open}],"demo",ctrl(),send))[0].calendar).toBe("undated");
 expect((await calendarChecks([item],"",ctrl(),send))[0].observances).toEqual(dates.observances);
 expect(send).not.toHaveBeenCalled();
});
it.each([401,403,429])("keeps date reminders and stops the search batch on %i",async status=>{
 const send=vi.fn(async()=>new Response(null,{status}));
 const checks=await calendarChecks([item,{...item,place:"Paris, France"}],"demo",ctrl(),send,noWait);
 expect(send).toHaveBeenCalledOnce();
 expect(checks.every(c=>c.calendar==="unavailable"&&hasDateWarning(c))).toBe(true);
});
it("still calculates the local calendar when the provider fails",async()=>{
 const [c]=await calendarChecks([item],"demo",ctrl(),async()=>{throw Error("offline")});
 expect(c.calendar).toBe("unavailable");
 expect(c.observances).toEqual(dates.observances);
});
it("cancellation makes no requests",async()=>{
 const c=new AbortController();c.abort();const send=vi.fn();
 await calendarChecks([item],"demo",c.signal,send,noWait);
 expect(send).not.toHaveBeenCalled();
});
