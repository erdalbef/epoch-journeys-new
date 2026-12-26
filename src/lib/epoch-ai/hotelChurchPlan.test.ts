import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {churchSuggestions,massDay} from "./hotelChurchPlan";
import {churchDecisionKey,stayForHotelDraft} from "./hotelProcurementReview";
import {POST} from "@/app/api/admin/epoch-ai/hotel-research/church/route";
const mocks=vi.hoisted(()=>({access:vi.fn(),tour:vi.fn(),records:vi.fn(),venues:vi.fn()}));
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:mocks.access}));
vi.mock("@/lib/db",()=>({db:{tour:{findUnique:mocks.tour},supplier:{findMany:mocks.venues},massArrangement:{findMany:mocks.records}}}));
const stockholm={city:"Stockholm",country:"Sweden",date:"2027-09-05"};
const oslo={...stockholm,city:"Oslo",country:"Norway"};
const parish={name:"Saint Peter Catholic Church",status:"ACTIVE",city:"Oslo",country:"Norway",
  preferred:false,website:"https://parish.example.org",notes:"Epoch church profile · Catholic · 2020-01-10 · Diocese register\nPrivate notes"};
const listing={title:"Saint Peter Catholic Church | Oslo",url:"https://parish.example.org/mass",description:"Sunday Mass at 10:00"};
describe("Church choices for a specific local day",()=>{
  it.each([["2027-09-04","Saturday","Saint Erik"],["2027-09-05","Sunday","Saint Eugenia"]])("uses diocesan weekday evidence %s",(date,day,name)=>{
    const options=churchSuggestions({...stockholm,date},[],[],[],"english");
    expect(options[0].name).toContain(name);
    expect(options[0].timing).toContain(day);
    expect(options[0].basis).toContain("weekly");
    expect(options[0].source).toContain("katolskakyrkan.se");
  });
  it("keeps the parish office separate from published public services",()=>{
    const choices=churchSuggestions(stockholm,[],[],[]);
    expect(choices.length).toBeGreaterThan(0);
    expect(choices[0].timing).toContain("confirmation");
    expect(choices[0].timing).not.toContain("18:00");
  });
  it("does not treat a weekly listing as a special-day service",()=>{
    expect(massDay("2027-03-28")?.special).toBe(true);
    expect(churchSuggestions({...stockholm,date:"2027-03-28"},[],[],[],"english")).toEqual([]);
  });
  it("respects the existing Good Friday rule in both venues",()=>{
    const stay={id:1,city:"Rome",checkIn:"2027-03-26",checkOut:"2027-03-27",rooms:20,massRoom:true};
    expect(massDay(stay.checkIn)?.blocked).toBe(true);
    expect(stayForHotelDraft(stay,churchDecisionKey(stay)).massRoom).toBe(false);
  });
  it("uses dated evidence before weekly or undated leads",()=>{
    const records=churchSuggestions(oslo,[parish],[],[listing,{...listing,title:"Saint John Catholic Church | Oslo",description:"Private Mass on 5 September 2027"}]);
    expect(records.map(v=>v.name)).toEqual(["Saint John Catholic Church",parish.name]);
    expect(records[1].reviewed).toBe(true);
    expect(JSON.stringify(records)).not.toContain("Private notes");
  });
  it.each(["Mass on 15 September 2027","Saturday Mass","Sunday Mass cancelled","No Mass on Sunday","Mass in summer on Sundays",
    "First Sunday Mass","Sunday confession. Monday Mass at 9:00"])("leaves out %s",description=>{
      expect(churchSuggestions(oslo,[],[],[{...listing,description:description.replace("Mass","Mass in English")}],"english")).toEqual([]);
  });
  it("can match a local-language weekday",()=>{
    const result=churchSuggestions({city:"Roma",country:"Italia",date:oslo.date},[],[],[
      {...listing,title:"Chiesa Cattolica San Luca | Roma",description:"Domenica Messa in inglese ore 10:00"}],"english");
    expect(result).toHaveLength(1);
  });
  it.each(["BLACKLISTED","INACTIVE","SUSPENDED"])("excludes %s even on public rediscovery",status=>{
    expect(churchSuggestions(oslo,[{...parish,status}],[],[listing])).toEqual([]);
  });
  it("excludes declined and conflicting venues",()=>{
    expect(churchSuggestions(oslo,[parish],["St Peter Church"],[listing])).toEqual([]);
    expect(churchSuggestions(oslo,[],[],[{...listing,title:"Evangelical Church | Oslo",description:"Catholic Mass on Sundays"}])).toEqual([]);
  });
  it("does not use a different city, non-Catholic profile or an unverified CRM profile",()=>{
    expect(churchSuggestions(oslo,[{...parish,city:"Bergen"},{...parish,notes:null},
      {...parish,notes:parish.notes.replace("Catholic","Other denomination")}],[],[])).toEqual([]);
  });
});
const request=(data:object=stockholm,origin="https://epoch.example")=>new Request("https://epoch.example/api/test",
  {method:"POST",headers:{origin,"Content-Type":"application/json"},body:JSON.stringify({tourId:"tour-private",...data})});
describe("Read-only church search",()=>{
  beforeEach(()=>{
    vi.stubEnv("BRAVE_SEARCH_API_KEY","fixture");
    vi.stubGlobal("fetch",vi.fn(async()=>Response.json({web:{results:[listing]}})));
    mocks.access.mockResolvedValue(null);mocks.tour.mockResolvedValue({id:"tour-private"});
    mocks.records.mockResolvedValue([]);mocks.venues.mockResolvedValue([parish]);
  });
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.resetAllMocks()});
  it("keeps private Mass separate from regular English Mass",()=>{
    const pages=[{...listing,description:"Sunday Mass in English at 10:00"},
      {...listing,title:"Holy Cross Catholic Parish | Oslo",description:"Pilgrim groups may request private Mass with their own priest."}];
    const first=churchSuggestions(oslo,[],[],pages);
    const backup=churchSuggestions(oslo,[],[],pages,"english");
    expect(first.map(x=>x.name)).toEqual(["Holy Cross Catholic Parish"]);
    expect(backup.map(x=>x.name)).toEqual([parish.name]);
    expect(backup[0].timing).toContain("10:00");
  });
  it("respects an explicit refusal even for a saved Catholic parish",()=>{
    expect(churchSuggestions(oslo,[parish],[],[{...listing,description:"No private Mass for visiting groups."}])).toEqual([]);
  });
  it.each(["Sunday Mass in French","Monday Mass in English","Sunday Mass. English classes","Sunday Mass in English cancelled","Sunday private Mass in English"])("does not assume English concelebration for %s",description=>{
    expect(churchSuggestions(oslo,[parish],[],[{...listing,description}],"english")).toEqual([]);
  });
  it("does not infer a public service from an undated CRM record",()=>{
    expect(churchSuggestions(oslo,[parish],[],[],"english")).toEqual([]);
  });
  it("rejects unauthorized requests before any data access",async()=>{
    mocks.access.mockResolvedValue(new Response(null,{status:403}));
    expect((await POST(request())).status).toBe(403);
    expect(mocks.tour).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects cross-origin and invalid date requests",async()=>{
    expect((await POST(request(oslo,"https://outside.example"))).status).toBe(403);
    expect((await POST(request({...oslo,date:"2027-02-31"}))).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(["CONFIRMED","REQUESTED","PENDING"])("checks existing %s before searching",async status=>{
    mocks.records.mockResolvedValue([{status,churchName:parish.name,massTime:"10:00"}]);
    const result=await (await POST(request(oslo))).json();
    expect(result.existing[0].status).toEqual(status);
    expect(result.choices).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("uses public destination and dates only, with no storage or disclosure of notes",async()=>{
    const response=await POST(request(oslo));
    const data=await response.json();
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(fetch).toHaveBeenCalledTimes(2);
    const url=vi.mocked(fetch).mock.calls[0][0].toString();
    expect(url).toContain("Sunday");
    expect(url).not.toContain("tour-private");
    expect(data.choices[0].reviewed).toBe(true);
    expect(JSON.stringify(data)).not.toContain("Private notes");
    expect(mocks.records.mock.calls[0][0].where.massDate.gte.toISOString()).toBe("2027-09-05T00:00:00.000Z");
  });
  it("uses available CRM evidence if search fails",async()=>{
    vi.mocked(fetch).mockRejectedValue(new Error("timeout"));
    const data=await (await POST(request(oslo))).json();
    expect(data.incomplete).toBe(true);
    expect(data.choices[0].name).toBe(parish.name);
    expect(data.choices[0].timing).toContain("Ask the parish");
  });
});
