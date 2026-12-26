import { describe, expect, it } from "vitest";
import { dailyRows, field, items, programme, recordFilter, resolveScope, rosterStatus, safeBrochure } from "./plan";

const date=new Date("2027-09-05T00:00:00Z");
const dates=[{id:"a",date},{id:"b",date}];
const groups=["a","b",null].map((departureDateId,i)=>({id:String(i),departureDateId,travelStartDateSnapshot:date,departureDateSnapshot:null}));
describe("Operational scope",()=>{
  it("uses foreign keys even for two departures on the same date",()=>{
    expect(resolveScope("d-a",dates,groups)?.ids).toEqual(["0"]);
    expect(resolveScope("d-b",dates,groups)?.ids).toEqual(["1"]);
  });
  it("keeps private bookings separate",()=>{
    expect(resolveScope("b-2",dates,groups)).toMatchObject({start:"2027-09-05",ids:["2"]});
    expect(resolveScope("b-0",dates,groups)).toBeNull();
  });
  it("does not infer a private date from another departure",()=>{
    expect(resolveScope("b-2",dates,[{...groups[2],travelStartDateSnapshot:null}])?.start).toBe("");
  });
  it.each(["","d-c","d-","b-9","__proto__"])("rejects unknown scope %s",key=>expect(resolveScope(key,dates,groups)).toBeNull());
  it("keeps shared records separate",()=>{
    expect(recordFilter("t",resolveScope("tour",dates,groups)!)).toEqual({tourId:"t",bookingId:null,departureDateId:null});
  });
  it("isolates even partially linked records",()=>{
    expect(recordFilter("t",resolveScope("d-a",dates,groups)!)).toEqual({AND:[{OR:[{tourId:"t"},{tourId:null}]},
      {OR:[{bookingId:{in:["0"]},departureDateId:null},{departureDateId:"a",bookingId:null},{departureDateId:"a",bookingId:{in:["0"]}}]}]});
  });
  it("requires an exact booking when no departure is linked",()=>{
    expect(recordFilter("t",resolveScope("b-2",dates,groups)!)).toMatchObject({AND:[{OR:[{tourId:"t"},{tourId:null}]},{OR:[{bookingId:{in:["2"]},departureDateId:null}]}]});
  });
});
describe("Evidence and planning",()=>{
  it("drops empty rows and does not pass contact information through",()=>{
    expect(items([{},null,3,{confirmed:true},{name:"  "},{name:"A",notes:"private",contactInfo:"private",confirmed:true}]))
      .toEqual([{name:"A",location:"",date:"",confirmed:true}]);
    expect(items(null)).toEqual([]);
  });
  it("does not treat text or unnamed rows as confirmations",()=>{
    expect(items([{name:"Coach",confirmed:"true"},{date:"2027-09-05",confirmed:true}]).every(x=>!x.confirmed)).toBe(true);
  });
  it("handles partial operational days",()=>{
    expect(dailyRows([{},null,{dayNumber:"2"},{mass:"St Erik",notes:"do not display"}])).toEqual([["","","","","","St Erik","","",""]]);
    expect(field({name:123},"name")).toBe("");
  });
  it("flags conflicts between dated itinerary and departure",()=>{
    const p=programme("Day 1 – 2027-09-04\nMass.\nDay 2 – 2027-09-05\nFerry",2,"2027-09-05");
    expect(p.rows[0]).toMatchObject({date:"2027-09-05",mismatch:true,tags:["Mass"]});
    expect(p.rows[1].date).toBe("2027-09-06");
  });
  it("handles Markdown titles, overnight services and multi-day trips",()=>{
    const p=programme("### **Day 1 – Stockholm**\nCoach and dinner\nDay 2 – Overnight ferry",2,"2027-12-31");
    expect(p.valid).toBe(true);
    expect(p.rows[1].date).toBe("2028-01-01");
    expect(p.rows[0].tags).toEqual(["Transport","Meals"]);
  });
  it("flags Good Friday",()=>expect(programme("Day 1 – City",1,"2027-03-26").rows[0].calendar?.blocked).toBe(true));
  it.each(["","Day 2 – Helsinki","Day 1\nDay 3","Day 1\nDay 1"])("never manufactures a scheduled day from %s",text=>{
    const p=programme(text,2,"2027-09-05");
    expect(p.valid).toBe(false);
    expect(p.rows.every(d=>!d.date)).toBe(true);
  });
  it("shows missing, extra and incomplete passenger records separately",()=>{
    expect(rosterStatus(20,18,1)).toBe("2 missing pilgrim records · 1 incomplete record");
    expect(rosterStatus(20,21,0)).toMatch(/extra/);
    expect(rosterStatus(0,0,0)).toMatch(/Check/);
    expect(rosterStatus(2,2,0)).toBe("Fields present");
  });
  it.each(["javascript:alert(1)","//evil.invalid","/\\evil","http://example.org","https://user:pw@example.org/","data:text/html,abc","file:///test",""])("rejects unsafe brochure URL %s",v=>expect(safeBrochure(v)).toBeNull());
  it("supports published brochure files",()=>{
    expect(safeBrochure("/files/brochure.pdf")).toBe("/files/brochure.pdf");
    expect(safeBrochure("https://example.org/b.pdf")).toBe("https://example.org/b.pdf");
  });
});
