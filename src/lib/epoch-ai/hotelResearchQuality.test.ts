import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {buildHotelBrief} from "./hotelExecutiveBrief";
import {accommodationContact} from "./hotelDepartment";
import {chooseHotelHomepage,discoveryIdentity,reviewedHotels} from "./hotelResearchSources";
import {extractHotelOfficialPage} from "./hotelOfficialPageExtraction";
import {extractStructuredHotelResearch} from "./hotelStructuredResearch";
import {hotelResearchForm} from "./hotelResearchForm";
import {publishedHotelVerification} from "./hotelPublicVerification";
import {POST as shortlist} from "@/app/api/admin/epoch-ai/hotel-research/shortlist/route";
import {POST as evidence} from "@/app/api/admin/epoch-ai/hotel-research/evidence/route";
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:async()=>null}));
const url="https://grandhotel.se/en/about-the-grand-hotel/contact-us";
const name="Grand Hôtel";
const property={title:name+" Stockholm",url,description:"Stockholm Room reservations reservations@grandhotel.se Telephone +46 8 679 35 60 … Mathias Dahlgren Restaurants reservations@mdghs.com … Email info@grandhotel.se"};
const post=(params:object)=>new Request("https://epoch.example/api",{
  method:"POST",headers:{origin:"https://epoch.example","Content-Type":"application/json"},
  body:JSON.stringify({city:"Stockholm",country:"Sweden",...params}),
});
beforeEach(()=>vi.stubEnv("BRAVE_SEARCH_API_KEY","mock-key"));
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()});
const fake=(pages:unknown[])=>Response.json({web:{results:pages}});
describe("Hotel department selection",()=>{
  it.each(["spa","restaurants","bar","private dining","wellness"])("excludes a booking address under %s",department=>{
    expect(accommodationContact("bookings@example.org",department+" bookings@example.org")).toBe(false);
  });
  it("omits a known restaurant inbox when the heading is missing",()=>{
    expect(accommodationContact("reservations@mdghs.com","reservations@mdghs.com")).toBe(false);
  });
  it("keeps group and sales in front of reservations in HTML",()=>{
    const result=extractHotelOfficialPage('<p>Restaurant <a href="mailto:table@example.org">Book</a></p><p>reservations@example.org sales@example.org groups@example.org</p>',url);
    expect(result.contacts.map(c=>c.category)).toEqual(["groups","sales","reservations"]);
  });
  it("does not pair a group inbox with a random telephone on a multi-contact page",()=>{
    const page=extractHotelOfficialPage('groups@example.org info@example.org <a href="tel:+46123456789">Call</a>',url);
    expect(hotelResearchForm(undefined,undefined,undefined,undefined,page).phone).toBe("");
  });
  it("uses the reviewed group email and corresponding phone for Stockholm, with a separate homepage",async()=>{
    vi.stubGlobal("fetch",vi.fn(async()=>fake([property])));
    const body=await (await evidence(post({hotelName:name,crmProfile:true}))).json();
    expect(body.supplierResearch.contacts[0]).toMatchObject({category:"groups",email:"event@grandhotel.se",sourceUrl:url,phone:{number:"+46 8 679 35 50"}});
    expect(body.crmEntries).toContainEqual({kind:"website",value:"https://grandhotel.se/en",sourceUrl:"https://grandhotel.se/en"});
    expect(body.crmEntries).toContainEqual({kind:"contact",value:"reservations@grandhotel.se",sourceUrl:url});
    expect(JSON.stringify(body.crmEntries)).not.toContain("mdghs.com");
    expect(body.structuredResearch.contacts.map((x:{email:string})=>x.email)).not.toContain("reservations@mdghs.com");
  });
  it("does not reuse the Stockholm contact in another country",()=>{
    expect(publishedHotelVerification(name,"Stockholm","USA")).toBeUndefined();
    expect(publishedHotelVerification(name,"Oslo","Norway")).toBeUndefined();
  });
  it("preserves a chain's hotel-specific landing page",()=>{
    const page={...property,url:"https://hotel.example/hotels/sweden/stockholm/primavera/"};
    expect(chooseHotelHomepage([{...page,url:page.url+"contact-us"},page])).toBe(page.url);
    expect(chooseHotelHomepage([property])).toBeUndefined();
  });
  it("discovers a sales mailbox beyond the initial room reservation result",async()=>{
    vi.stubGlobal("fetch",vi.fn(async (input:URL)=>fake([{title:"Hotel Primavera Stockholm",url:"https://primavera.example/",
      description:input.searchParams.get("q")?.includes("meetings events sales email")?
      "Stockholm group sales sales@primavera.example Telephone +46 8 111 22 33":"Stockholm rooms reservations@primavera.example Telephone +46 8 222 33 44"}])));
    const body=await (await evidence(post({hotelName:"Hotel Primavera",crmProfile:true}))).json();
    expect(body.supplierResearch.contacts[0]).toMatchObject({email:"sales@primavera.example",phone:{number:"+46 8 111 22 33"}});
  });
});
describe("Inventory and guest evidence",()=>{
  it.each(["Antal rum: 279","Number of rooms: 279","Hotellet har 279 rum","279 rooms & suites","The hotel has 279 rooms, 70 suites"])("extracts %s",description=>{
    expect(extractStructuredHotelResearch(name,[{...property,description}]).capacities.map(c=>c.totalRooms)).toEqual([279]);
  });
  it.each(["24 meeting rooms","Book up to 100 rooms & suites","Conference rooms: 234","Reserve 12–30 guest rooms","Hotel has 20 rooms available"])("does not use %s as inventory",description=>{
    expect(extractStructuredHotelResearch(name,[{...property,description}]).capacities).toEqual([]);
  });
  const review={title:name+" Stockholm",url:"https://www.booking.com/reviews/se/hotel/grand-stockholm.html",description:"Gästbetyg 8,8 av 10"};
  it("recognizes explicit Swedish review scales",()=>expect(buildHotelBrief(name,[review],"Stockholm").ratingOutOfFive).toBe(4.4));
  it("requires the correct city",()=>expect(buildHotelBrief(name,[review],"Paris").rating).toBeUndefined());
  it("does not treat hotel stars as guest scores",()=>expect(buildHotelBrief(name,[{...review,description:"5 star hotel. 199 reviews"}]).rating).toBeUndefined());
  it("rejects a rating from a similarly named platform",()=>expect(buildHotelBrief(name,[{...review,url:"https://fakebooking.com/hotel/se/grand.html"}]).rating).toBeUndefined());
  it("deduplicates property name variants",()=>expect(discoveryIdentity("Grand Hotel, Stockholm","Stockholm")).toBe(discoveryIdentity(name,"Stockholm")));
  it("keeps sourced Stockholm leads local, without invented ratings",async()=>{
    const search=vi.fn(async()=>fake([]));
    vi.stubGlobal("fetch",search);
    const body=await (await shortlist(post({knownNames:["Scandic Continental"]}))).json();
    expect(body.discovered).toHaveLength(3);
    expect(body.capacities[name]).toMatchObject({totalRooms:279,status:"published-indication"});
    expect(body.briefs[name].rating).toBeUndefined();
    expect(reviewedHotels("Stockholm","USA")).toEqual([]);
    expect(search.mock.calls.length).toBeLessThanOrEqual(12);
  });
  it("keeps conflicting inventory out of the shortlist totals",async()=>{
    vi.stubGlobal("fetch",vi.fn(async()=>fake([{...property,description:"Stockholm hotel has 215 rooms. The property offers 225 guest rooms."}])));
    const body=await (await shortlist(post({knownNames:[]}))).json();
    expect(body.capacities[name]).toBeUndefined();
    expect(body.conflictingCounts).toContain(name);
  });
  it("expands a thin search outside Stockholm, using the same request limit",async()=>{
    const search=vi.fn(async(input:URL)=>{
      const q=input.searchParams.get("q")||"";
      return fake(q.includes("central four star")?["Aster","Jasmine","Lilac","Rose"].map(n=>({
        title:"Hotel "+n+" Lisbon",url:"https://"+n.toLowerCase()+".example/", description:"Lisbon city centre, 120 guest rooms"
      })):[]);
    });
    vi.stubGlobal("fetch",search);
    const body=await (await shortlist(post({city:"Lisbon",country:"Portugal",knownNames:[]}))).json();
    expect(body.discovered).toHaveLength(4);
    expect(search.mock.calls.length).toBeLessThanOrEqual(12);
  });
});
