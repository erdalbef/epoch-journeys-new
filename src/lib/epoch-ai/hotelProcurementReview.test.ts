import {describe,expect,it} from "vitest";
import {churchDecisionKey,stayForHotelDraft,combineResearch,draftHotel,propertyMatches,registrationIssues,restoreStay,stayMarker,toggleQuote} from "./hotelProcurementReview";
import {inquiry,createProcurementStay} from "./hotelProcurement";
import {hotelResearchForm} from "./hotelResearchForm";
import type {HotelSupplierResearch} from "./hotelSupplierResearch";

const stays = ["Paris","Lisbon","Paris"].map((city,id) => ({
  ...createProcurementStay(id,city),checkIn:"2027-05-0"+(id+1),checkOut:"2027-05-0"+(id+2)
}));
const saved = JSON.stringify({index:2,marker:stayMarker(stays[2])});
describe("Stay navigation",()=>{
  it("restores the right visit after a refresh",()=>expect(restoreStay(stays,saved)).toBe(2));
  it("survives renumbering",()=>expect(restoreStay([{...stays[2],id:0}],saved)).toBe(0));
  it("ignores a removed stay",()=>expect(restoreStay(stays.slice(0,2),saved)).toBeUndefined());
  it.each(["bad",null,"{}","null"])("ignores invalid storage %s",s=>expect(restoreStay(stays,s)).toBeUndefined());
  it("distinguishes repeated undated visits by position",()=>{
    const same=stays.map((s,id)=>({...stays[0],id}));
    expect(restoreStay(same,JSON.stringify({index:1,marker:stayMarker(same[1])}))).toBe(1);
  });
});
const hotels = ["Paris","Lisbon","Lisbon"].map((city,i)=>({id:String(i),city,name:"Hotel Central",
  country:i?"Portugal":"France",email:i+"@hotel.example",contacts:[],preferred:false}));
const selected={name:"Hotel Central",supplierId:"1"};
describe("Draft recipients",()=>{
  it("uses an explicit supplier ID even with identical property names",()=>expect(draftHotel(selected,hotels)?.email).toBe("1@hotel.example"));
  it("never assigns a CRM recipient to an unregistered lead",()=>expect(draftHotel({name:selected.name},hotels)).toBeUndefined());
  it("does not reassign removed records",()=>expect(draftHotel(selected,[hotels[0]])).toBeUndefined());
  it("flags renamed records for review",()=>expect(draftHotel({...selected,name:"New"},hotels)).toBeUndefined());
  it("preserves separate same-name choices",()=>{
    const other={...selected,supplierId:"2"};
    expect(toggleQuote(toggleQuote([selected],other,true),selected,false)).toEqual([other]);
  });
  it("requires the property and exact city",()=>expect(propertyMatches("Hôtel Central","Paris","France",hotels)).toEqual([hotels[0]]));
  it("does not match a different country",()=>expect(propertyMatches("Hotel Central","Paris","USA",hotels)).toEqual([]));
  it("keeps duplicate candidates for review",()=>expect(propertyMatches("Hotel Central","Lisbon","Portugal",hotels)).toHaveLength(2));
});
describe("Supplier registration",()=>{
  it("allows a verified contact with valid dates",()=>expect(registrationIssues(stays[1],true,true,"+123").issues).toEqual([]));
  it("explains both missing checks for an otherwise valid pending lead",()=>expect(registrationIssues(stays[1],true,false," ")).toMatchObject({stayReady:true,issues:[expect.any(String),expect.any(String)]}));
  it.each([{checkIn:""},{checkOut:"2026-01-01"},{rooms:0},{rooms:251}])("blocks incomplete stays %o",fields=>{
    expect(registrationIssues({...stays[1],...fields},true,true,"1").stayReady).toBe(false);
  });
  it("requires a location",()=>expect(registrationIssues(stays[0],false,true,"1").stayReady).toBe(false));
});
const seed:HotelSupplierResearch={facilities:[],contacts:[{email:"sales@hotel.example",category:"sales",sourceUrl:"https://hotel.example/contact",sourceTitle:"Hotel",status:"requires-admin-verification"}],
  phone:{number:"+351 123456789",sourceUrl:"https://hotel.example/contact"},suggestedFacilitiesSource:"https://hotel.example/rooms"};
describe("Source-backed suggestions",()=>{
  it("retains matched evidence if a second search has gaps",()=>{
    const merged=combineResearch({contacts:[],facilities:[]},seed);
    expect(hotelResearchForm(merged,undefined,undefined,undefined)).toMatchObject({email:"sales@hotel.example",source:"https://hotel.example/contact",phone:"+351 123456789",facilities:seed.suggestedFacilitiesSource});
  });
  it("respects deliberately cleared fields",()=>{
    expect(hotelResearchForm(combineResearch(undefined,seed),undefined,{email:"",source:"",phone:""},"")).toMatchObject({email:"",source:"",phone:"",facilities:""});
  });
  it("keeps a newer email paired with its own source",()=>{
    const updated={...seed.contacts[0],email:"group@hotel.example",sourceUrl:"https://hotel.example/new"};
    expect(combineResearch({contacts:[updated],facilities:[]},seed)?.contacts).toEqual([updated]);
  });
  it("rejects an unsafe facilities URL",()=>{
    expect(combineResearch({contacts:[],facilities:[]},{...seed,suggestedFacilitiesSource:"http://localhost/"})?.suggestedFacilitiesSource).toBeUndefined();
  });
});

describe("Church booking before a private hotel room",()=>{
  const plan={id:2,city:"Oslo",country:"Norway",rooms:20,massRoom:true,
    checkIn:"2027-09-03",checkOut:"2027-09-05",massDate:"2027-09-04"};
  const confirmedKey=churchDecisionKey(plan);
  it("keeps a suggested itinerary date without requesting a room",()=>{
    const draft=stayForHotelDraft(plan);
    expect(draft.massDate).toBe("2027-09-04");
    expect(inquiry(draft,"Hotel Nord").body).not.toContain("private meeting room");
    expect(plan.massRoom).toBe(true);
  });
  it("includes time, duration and charges only with a church unavailable decision",()=>{
    const body=inquiry(stayForHotelDraft(plan,confirmedKey),"Hotel Nord").body;
    expect(body).toContain("private meeting room");
    expect(body).toContain("Mass on 4 September 2027");
    expect(body).toContain("available time, permitted duration");
    expect(body).toContain("complimentary or subject to a charge");
  });
  it.each([{massRoom:false},{id:3},{city:"Stockholm"},{country:"Sweden"},{massDate:"2027-09-05"},
    {checkIn:"2027-09-02"},{checkOut:"2027-09-06"}])("does not carry over permission after a change %o",change=>{
    expect(stayForHotelDraft({...plan,...change},confirmedKey).massRoom).toBe(false);
  });
  it("never requests a room outside the stay",()=>{
    const invalid={...plan,massDate:"2027-09-06"};
    expect(stayForHotelDraft(invalid,churchDecisionKey(invalid)).massRoom).toBe(false);
  });
});
