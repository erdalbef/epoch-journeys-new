import { it, expect } from "vitest";
import { reviewStandard, rateChecks, minutesIn } from "./standardReview";
import { churchProfile, checkMass, profileNotes, massConcern } from "./churchReview";
import { planCoachDay, type Stop } from "./coachTiming";
import { buildSuitabilityReview } from "./hotelSuitabilityReview";
import { reviewItinerary, type ItineraryDay } from "./itineraryReview";
import { balkanStays, nights } from "./hotelProcurement";

const leg=(drive:number,patch:Partial<Stop>={}):Stop=>({to:"Stop",drive,delay:0,rest:false,fixed:"",stay:0,activity:"Stop",...patch});
const lunch=leg(120,{activity:"Lunch",stay:90,rest:true});
it("counts a suitable lunch once",()=>{
  const result=planCoachDay("08:30",[lunch,leg(120)]);
  expect(result).toMatchObject({elapsed:330,driving:240,breaks:0});
  expect(result.timeline[1].arrival).toBe("14:00");
});
it("counts a separate stop in the six-hour example",()=>{
  const result=planCoachDay("08:30",[leg(180,{activity:"Lunch",stay:90,rest:true}),leg(60)]);
  expect(result).toMatchObject({elapsed:360,driving:240,breaks:1});
  expect(result.timeline[0].pauses).toEqual(["10:30"]);
  expect(result.timeline[1].arrival).toBe("14:30");
});
it("carries driving across a short stop",()=>expect(planCoachDay("08:30",[leg(90,{stay:10,rest:true}),leg(31)]).breaks).toBe(1));
it("resets for a suitable visit",()=>expect(planCoachDay("08:30",[leg(90,{stay:45,rest:true}),leg(31)]).breaks).toBe(0));
it("distinguishes waiting, borders and lateness",()=>{
  const result=planCoachDay("08:30",[leg(60,{delay:30,fixed:"10:30",stay:60,activity:"Mass"}),leg(60,{fixed:"12:00"})]);
  expect(result.timeline[0]).toMatchObject({arrival:"10:00",wait:30,leave:"11:30"});
  expect(result.warnings.join()).toContain("Late by 30");
});
it.each([null,-1,0.5,1441])("keeps later times unknown for %s",delay=>{
  expect(planCoachDay("08:00",[leg(30,{delay}),lunch]).timeline).toHaveLength(0);
});
it("flags late arrival, prolonged driving, missing lunch and Mass",()=>{
  expect(planCoachDay("07:30",[leg(400,{delay:400})]).warnings.join()).toMatch(/08:00.*19:00.*lunch.*Mass.*five hours.*11 hours/);
});
it("keeps transfer costs but exempts departure lunch",()=>expect(planCoachDay("08:00",[leg(120)],"departure").warnings).toEqual([]));
it("shows the next day",()=>expect(planCoachDay("23:00",[leg(90)]).timeline[0].arrival).toBe("00:30 +1d"));
it.each([["90 min",90],["1 h 30",90],["1.5 hours",90],["120 minutes",120],["2 hours",120],["unknown",null]] as const)("reads %s",(s,n)=>expect(minutesIn(s)).toBe(n));
const day:ItineraryDay={day:2,dayType:"transfer",title:"Sarajevo to Kotor Bay",overnightCity:"Kotor Bay",overnight:"Hotel in Kotor Bay",
  massPlan:"",description:"Cross the border by private coach.",lunchPlan:"60 minutes",comfortBreakPlan:"",logistics:""};
const days:ItineraryDay[]=[{...day,day:1,dayType:"arrival",overnightCity:"Sarajevo"},day,
  {...day,day:3,dayType:"departure",overnightCity:"",title:"Fly home"}];
it("checks concrete problems and exceptions separately",()=>{
  const r=reviewStandard({days});
  expect(r.findings.filter(f=>f.status==="Confirmed issue")).toHaveLength(2);
  expect(r.findings.map(f=>f.action).join()).toMatch(/stops.*border/);
  expect(r).toMatchObject({nights:2,operating:3,full:1});
});
it("takes account of a Good Friday exception",()=>{
  const r=reviewStandard({days,start:"2027-03-25"});
  expect(r.findings.some(f=>f.status==="Acceptable exception")).toBe(true);
  expect(r.findings.some(f=>f.action.includes("No clear daily Mass"))).toBe(false);
});
const itinerary="Day 1 · Arrive Sarajevo\nOvernight: Sarajevo\nDay 2 · Kotor Bay\nMass at the hotel. Dinner at a local restaurant. Stairs.\nOvernight: Kotor Bay\nDay 3 · Departure\nAirport transfer";
const audit=reviewStandard({itinerary,start:"2027-05-07",end:"2027-05-10",boardDates:new Set(["2027-05-08"]),hotelNights:4,services:[],agentCopy:"Net rate"}).findings.map(f=>f.action).join(" ");
it.each(["different numbers","private room","HB","accessible alternative","confidential","coach has 0","Tour Manager has 0","against 4"])("finds %s",s=>expect(audit).toContain(s));
it("handles unnumbered text conservatively",()=>expect(reviewStandard({itinerary:"Proposed tour"}).findings[0].action).toContain("Reconcile"));
it("keeps actual Balkan reference planning data unchanged",()=>{
  expect(balkanStays.reduce((n,s)=>n+nights(s),0)).toBe(12);
  expect(balkanStays.filter(s=>s.massRoom).map(s=>s.city)).toEqual(["Kotor Bay"]);
});
it("excludes outbound flight-only services",()=>{
  const r=reviewStandard({itinerary:"Day 1 Outbound flight\nMeals: L✓\nDay 2 Arrive\nOvernight: Sarajevo\nDay 3 Depart",first:"overnight_flight"});
  expect(r).toMatchObject({operating:2,full:0,nights:1});
  expect(r.findings.some(f=>f.action.includes("exceptional pilgrim lunch"))).toBe(true);
});
it("asks hotels for group handling and tax details",()=>{
  const r=buildSuitabilityReview({roomsRequested:20,totalRooms:18,massRoomRequired:true,marked:{},hasPublicFacilitiesSource:false});
  expect(r.questions.join()).toMatch(/gradient.*porterage.*city tax.*smaller.*priest/i);
});
it("checks missing rates and tax, porterage, breakfast and beverages",()=>{
  expect(rateChecks()[0]).toContain("supplier rate");
  expect(rateChecks({} as Parameters<typeof rateChecks>[0]).join()).toMatch(/breakfast.*porterage.*city tax.*drinks/);
});
const profile={affiliation:"Catholic" as const,date:"2026-01-01",source:"Diocesan directory reference 12"};
const venue={name:"St. Mark",type:"CHURCH_SHRINE",status:"ACTIVE",notes:profileNotes(profile,"other notes")};
const data={venueKind:"church",churchName:venue.name,supplierId:"c",affiliationReviewed:true,language:"English",
  status:"CONFIRMED",massDate:"2027-05-08",massTime:"17:00",tourId:"t",confirmationReference:"Parish confirmation 23"};
it("round trips existing notes and profile",()=>expect(churchProfile(venue.notes)).toEqual({profile,notes:"other notes"}));
it("preserves legacy notes and never infers affiliation from a name",()=>expect(churchProfile("Catholic cathedral").profile.affiliation).toBe("Unverified"));
it("requires a dated source",()=>expect(()=>profileNotes({...profile,source:""},"")).toThrow());
it("records dated confirmation separately",()=>expect(checkMass(data,venue)).toBe(""));
it.each([{massTime:""},{confirmationReference:""},{affiliationReviewed:false},{language:""},{massDate:"2027-03-26"},{churchName:"Another church"},{tourId:""}])("rejects missing or conflicting evidence %o",v=>expect(checkMass({...data,...v},venue)).toBeTruthy());
it.each([{type:"HOTEL"},{status:"INACTIVE"},{notes:""},{notes:profileNotes({...profile,affiliation:"Other denomination"},"")}])("rejects unsuitable linked record %o",v=>expect(checkMass(data,{...venue,...v})).toBeTruthy());
it("pending is distinct from requested",()=>{
  expect(checkMass({...data,status:"PENDING"},{...venue,notes:""})).toBe("");
  expect(checkMass({...data,status:"REQUESTED"},{...venue,notes:""})).toBeTruthy();
});
it("requires both hotel approvals",()=>{
  const hotel={...data,supplierId:"",venueKind:"hotel",churchName:"Meeting room",priestApproval:"reference"};
  expect(checkMass(hotel)).toBeTruthy();
  expect(checkMass({...hotel,churchApproval:"diocesan reference"})).toBe("");
});
it("keeps heritage visits separate from Mass",()=>{
  expect(massConcern("Visit an Orthodox church. Mass at a Catholic parish.")).toBe(false);
  const r=reviewItinerary({days:days.map(d=>({...d,massPlan:"Mass at St. Mark Orthodox Cathedral"})),journeyOverview:"",reviewNotes:[]},3,"arrival_day1");
  expect(r.blocking.join()).toContain("conflicting Mass");
});
it("checks explicit schedule fields in imported text",()=>{
  const r=reviewStandard({itinerary:"Day 1 Arrive\nDay 2 Transfer\nCoach departs 07:00\n12:00–13:00 Lunch\nDriving time: 6 hours\nHotel arrival 19:30\nDay 3 Departure"});
  expect(r.findings.map(f=>f.action).join()).toMatch(/08:00.*19:00.*11 hours.*five hours.*60 min/);
});
it("does not block a heritage visit with a distinct Catholic Mass",()=>{
  const r=reviewItinerary({days:days.map(d=>({...d,massPlan:"Mass at a Catholic parish.",description:"Visit an Orthodox church."})),journeyOverview:"",reviewNotes:[]},3,"arrival_day1");
  expect(r.blocking).toEqual([]);
});
