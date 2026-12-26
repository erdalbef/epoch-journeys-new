import {it,describe,expect,vi,afterEach} from "vitest";
import {buildHotelBrief} from "./hotelExecutiveBrief";
import {rankShortlist} from "./hotelShortlist";
import {discoveryIdentity} from "./hotelResearchSources";
import {candidateNameFromSearchTitle} from "./hotelWebResearch";
import {buildHotelCrmEntries,parseHotelCrmEntries} from "./hotelCrmProfile";
import {buildHotelSupplierResearch} from "./hotelSupplierResearch";
import {selectHotelOfficialSiteCandidates} from "./hotelOfficialSiteSelection";
import {POST} from "@/app/api/admin/epoch-ai/hotel-research/shortlist/route";
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:async()=>null}));
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});

const hotel="Clarion Hotel Sign";
const booking="https://www.booking.com/hotel/se/clarion-sign.html";
function brief(description:string,title=hotel+", Stockholm",url=booking){
  return buildHotelBrief(hotel,[{title,url,description}],"Stockholm");
}
describe("Overall guest scores",()=>{
  it("picks the overall score and its count from a mixed listing",()=>{
    const result=brief("Excellent location – rated 9.3/10! (score from 6803 reviews) … 8.4 Rated: Very Good 8.4 – based on 6,941 reviews");
    expect(result).toMatchObject({ratingOutOfFive:4.2,rating:"Booking.com: 8.4/10 (6,941 reviews)",ratingSourceUrl:booking});
  });
  it.each(["Location rating 9.9/10","Staff rated 5/5","Couples rated 9.6/10","Rated 9/10 for location",
    "Category review score 10/10","Comfort rating 9/10","Excellent location – rated 9.3/10! (score from 6803 reviews)",
    "8.4 based on 302 reviews","Hotel stars 5/5","Guest rating 13/10","Guest rating 9/10 … Overall rating 4/10",
    "Review score 8.9/10 for cleanliness","5-star hotel with 421 guest reviews","Location 9.8 Very Good · 300 reviews"
  ])("ignores ambiguous or non-overall evidence %s",description=>{
    expect(brief(description).rating).toBeUndefined();
  });
  it.each([
    ["Guest reviews See availability 8.4 Very Good · 412 reviews",4.2],
    ["8.1 Very Good · 4,138 reviews",4.05],
    ["9.0 Rated: Wonderful 9 – based on 999 reviews",4.5],
    ["Location rated 9.9/10. Guest score 7.2/10",3.6],
    ["Gästbetyg 8,8 av 10",4.4],
    ["Note globale 8,6 sur 10",4.3],
    ["Gesamtbewertung 8,8 von 10",4.4],
    ["Puntuación general 8,3 de 10",4.15]
  ] as const)("recognizes %s", (description,score)=>expect(brief(description).ratingOutOfFive).toBe(score));
  it("does not infer a scale for other sites",()=>{
    expect(brief("9.0 Rated: Wonderful 9 – based on 999 reviews",hotel+" Stockholm","https://www.expedia.com/Hotel-Information").rating).toBeUndefined();
  });
  it("does not assign the score of a longer hotel name",()=>{
    expect(buildHotelBrief("Grand Hôtel",[{title:"Grand Hotel Palace Stockholm",url:booking,description:"Guest rating 10/10"}],"Stockholm").rating).toBeUndefined();
  });
  it("keeps a short distinctive property name when it is a full match",()=>{
    expect(buildHotelBrief("Hotel C Stockholm",[{title:"Hotel C Stockholm, Stockholm",url:"https://www.booking.com/hotel/se/c.html",description:"Guest rating 8/10"}],"Stockholm").ratingOutOfFive).toBe(4);
  });
  it("requires the property name, including short distinctive words",()=>{
    expect(buildHotelBrief("Hotel C Stockholm",[{title:"Hotel D Stockholm",url:booking,description:"Guest rating 10/10"}],"Stockholm").rating).toBeUndefined();
  });
});
describe("Property identity",()=>{
  it("merges the Grand Hôtel alias in a directory listing",()=>{
    const alias="Grand Hotel Stockholm, Stockholm: Five Star Alliance";
    expect(discoveryIdentity(alias,"Stockholm")).toBe(discoveryIdentity("Grand Hôtel","Stockholm"));
    expect(discoveryIdentity("Grand Hotel Palace Stockholm","Stockholm")).not.toBe(discoveryIdentity(alias,"Stockholm"));
  });
  it.each([
    ["≡ VICTORY HOTEL 4★ ≡ Stockholm, Sweden ≡ Updated Rates","VICTORY HOTEL"],
    ["≡ VICTORY HOTEL 4* ≡ Stockholm, Sweden ≡ Updated Rates","VICTORY HOTEL"],
    ["Hotel Indigo, Stockholm, Sweden (updated prices 2027)","Hotel Indigo"],
    ["Central Hotel – Old Town | Official site","Central Hotel – Old Town"],
    ["Hotel Plaza ≡ Search for holiday destinations",""]
  ])("cleans a web title %s",(raw,expected)=>expect(candidateNameFromSearchTitle(raw,"Stockholm","Sweden")).toBe(expected));
});
describe("Shortlist and follow-up",()=>{
  function item(name:string,ratingOutOfFive:number,totalRooms:number,inCrm=false){
    return {name,brief:{ratingOutOfFive,ratingSourceUrl:booking,reasons:[],sourceUrls:[]},capacity:{totalRooms},inCrm,manual:false,conflict:false};
  }
  it("keeps four qualified hotels first and separates extras and leads",()=>{
    const names=[item("a",4.6,110),item("b",4.2,540),item("c",4.2,100,true),item("d",4.2,201),item("e",4,80),
      item("f",3.9,900),item("g",4.9,79),{...item("h",5,600),conflict:true},{...item("i",5,500),brief:undefined,manual:true}];
    const {top,extra,leads}=rankShortlist(names,20);
    expect(top.map(x=>x.name)).toEqual(["a","c","b","d"]);
    expect(extra.map(x=>x.name)).toEqual(["e"]);
    expect(leads.map(x=>x.name).sort()).toEqual(["f","g","h","i"]);
  });
  it("never pads a shortlist with insufficient inventory, unrated or unsourced hotels",()=>{
    const bad=item("b",4.8,140);bad.brief.ratingSourceUrl="";
    expect(rankShortlist([item("a",4.7,99),bad,item("c",4.1,132)],100).top.map(x=>x.name)).toEqual(["c"]);
  });
  it.each(["Conference rooms and restaurant photographs","Chapel","Private function rooms","Private Catholic Mass available on request"])("does not turn %s into a Mass confirmation",description=>{
    const page={url:"https://grandhotel.se/en/",title:"Grand Hôtel Stockholm",description:"Stockholm "+description+" with elevators."};
    const sites=selectHotelOfficialSiteCandidates("Grand Hôtel",[page]);
    const research=buildHotelSupplierResearch("Grand Hôtel","Stockholm",[page],sites,[],[]);
    expect(research.facilities.find(f=>f.id==="mass")?.evidence).toBeUndefined();
    expect(research.facilities.find(f=>f.id==="lifts")?.evidence).toBeTruthy();
    expect(buildHotelCrmEntries("Stockholm",[page],sites,research,[]).some(e=>e.value.startsWith("Private room for Mass"))).toBe(false);
  });
  it("rejects a stale automatically generated Mass note",()=>{
    expect(()=>parseHotelCrmEntries([{kind:"fact",value:"Private room for Mass — conference room photos",sourceUrl:booking}])).toThrow(/directly/);
  });
  it("deduplicates before spending search calls and retries ratings individually",async()=>{
    vi.stubEnv("BRAVE_SEARCH_API_KEY","offline-test");
    const fetch=vi.fn(async(url:URL)=>{
      const q=url.searchParams.get("q")??"";
      const specific=q.includes("guest rating reviews") && !q.includes(" OR ");
      const pages=specific ? [{title:"Clarion Hotel Sign, Stockholm",url:booking,description:"Guest score 8.5/10"}]
        : [{title:"Grand Hotel Stockholm, Stockholm: Five Star Alliance",url:"https://directory.example/stockholm/grand",description:""}];
      return Response.json({web:{results:pages}});
    });
    vi.stubGlobal("fetch",fetch);
    const response=await POST(new Request("https://epoch.example/api",{method:"POST",headers:{origin:"https://epoch.example",
      "Content-Type":"application/json"},body:JSON.stringify({city:"Stockholm",country:"Sweden",knownNames:[]})}));
    const result=await response.json();
    expect(result.discovered.filter((d:{name:string})=>d.name.startsWith("Grand"))).toHaveLength(1);
    expect(result.briefs[hotel].ratingOutOfFive).toBe(4.25);
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(12);
  });
});
