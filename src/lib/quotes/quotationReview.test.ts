import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { quotationReview, stages } from "./quotationReview";
import { calculateNetGroupPricing } from "./netGroupPricing";
import QuoteCreateForm from "@/components/quotes/QuoteCreateForm";
import QuotePage from "@/app/(admin)/admin/quotes/new/page";
import EpochQuotePreparation from "@/components/quotes/create/EpochQuotePreparation";
const mocks=vi.hoisted(()=>({session:vi.fn(),tours:vi.fn(),agent:vi.fn(),request:vi.fn()}));
vi.mock("next/navigation",()=>({
  useRouter:()=>({push:vi.fn(),refresh:vi.fn()}),notFound:()=>{throw Error("unknown");},
  redirect:(url:string)=>{throw Error(url);}
}));
vi.mock("next-auth",()=>({getServerSession:mocks.session}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("@/lib/quote-queries",()=>({getToursForQuoteForm:mocks.tours}));
vi.mock("@/lib/db",()=>({db:{user:{findMany:mocks.agent},customTourRequest:{findUnique:mocks.request}}}));

type Input=Parameters<typeof quotationReview>[0];
const stay={city:"Stockholm",nights:2,checkIn:"2027-09-05",checkOut:"2027-09-07"};
const hotel={hotelName:"Hotel A",destination:"Stockholm",nights:2,stayType:"CORE",singlePerPerson:140,doubleTwinPerPerson:90};
const bus={label:"Coach",category:"BUS",scope:"CORE",costMode:"TOTAL",totalContractCost:1000,
  dailyRate:0,numberOfDays:1,hotelNights:0,hotelPerNight:0,mealDays:0,mealsPerDay:0};
const initial:Input={paying:24,start:stay.checkIn,end:stay.checkOut,selectedTour:true,hasAgent:true,
  operations:[bus],hotels:[hotel],services:[],compMismatch:false,missingRooms:[],mealErrors:[],outdated:false,
  plan:{hotels:[stay],ferries:[],operations:["BUS"],visits:0},hasPrice:true,reconciles:true,belowCost:false};
const check=(patch:Partial<Input>)=>quotationReview({...initial,...patch});
const tour={id:"nordic",title:"Scandinavia",category:"Pilgrimage",startingPrice:null,currency:"EUR",
  itinerary:"Day 1 - Stockholm\nDinner and overnight in Stockholm.\nDay 2 - Stockholm\nCoach: Sightseeing\nOvernight in Stockholm.\nDay 3 - Depart",overviewItinerary:null};
describe("Quotation review",()=>{
  it("allows Single and Double/Twin without requiring Triple",()=>expect(check({})).toEqual([]));
  it.each([0,-1,1.5,NaN])("rejects an invalid paying count %s",paying=>expect(check({paying})[0].stage).toBe("group"));
  it.each(["","2027-09-05","2027-02-30"])("checks missing and invalid dates %s",end=>expect(check({end})[0].stage).toBe("group"));
  it("flags a missing Single rate",()=>expect(check({hotels:[{...hotel,singlePerPerson:0}]})[0].message).toContain("Single"));
  it("flags an invalid Double/Twin rate",()=>expect(check({hotels:[{...hotel,doubleTwinPerPerson:NaN}]})[0].message).toContain("Double/Twin"));
  it("distinguishes city tax checks and expired estimates",()=>expect(check({hotels:[{...hotel,supplierRateValidity:"EXPIRED_ESTIMATE",supplierCityTaxNeedsReview:true}]})).toHaveLength(2));
  it("does not reuse a hotel row across two visits",()=>expect(check({plan:{...initial.plan!,hotels:[stay,stay]}})).toHaveLength(1));
  it("requires the correct dated stay",()=>expect(check({hotels:[{...hotel,stayCheckIn:"2027-09-07"}]})[0].stage).toBe("hotels"));
  it("excludes pre-tour accommodation from core coverage",()=>expect(check({hotels:[{...hotel,stayType:"PRE"}]})[0].stage).toBe("hotels"));
  it("detects an unpriced ferry or a missing crossing",()=>{
    const plan={...initial.plan!,ferries:[{}]};
    expect(check({plan})[0].message).toContain("ferry");
    expect(check({plan,operations:[bus,{...bus,label:"Ferry",category:"FERRY",totalContractCost:0}]})[0].stage).toBe("services");
  });
  it("checks guide coverage and admissions",()=>expect(check({plan:{...initial.plan!,operations:["TOUR_GUIDE"],visits:1}})).toHaveLength(2));
  it("checks the chosen contract mode",()=>{
    expect(check({operations:[{...bus,costMode:"DAILY"}]})).toHaveLength(1);
    expect(check({operations:[{...bus,costMode:"DAILY",dailyRate:100}]})).toEqual([]);
  });
  it("distinguishes included staff lodging from an unpriced room",()=>{
    expect(check({operations:[{...bus,hotelNights:2}]})).toHaveLength(1);
    expect(check({operations:[{...bus,hotelNights:2,accommodationCoveredElsewhere:true}]})).toHaveLength(0);
  });
  it("flags unpriced services and ignores an untouched entrance placeholder",()=>{
    const service={category:"ENTRANCE",label:"",unitCost:0,quantity:1};
    expect(check({services:[service,{...service,label:"Museum"}]})).toEqual([{stage:"services",message:expect.stringContaining("Museum")}]);
  });
  it("keeps separate warnings for COMPs, meals, pricing and reconciliation",()=>{
    const issues=check({compMismatch:true,missingRooms:["Priest"],mealErrors:["Dinner"],belowCost:true,reconciles:false,hasPrice:false,outdated:true});
    expect(new Set(issues.map(i=>i.stage))).toEqual(new Set(stages));
    expect(issues).toHaveLength(7);
  });
  it("preserves group allocation and complimentary expenses",()=>{
    const q=calculateNetGroupPricing({payingPassengers:20,freePassengers:2,hotelSinglePerPayingPax:140,
      hotelDoubleTwinPerPayingPax:90,hotelTriplePerPayingPax:0,otherPerPersonCost:10,groupOperationalCost:1000,epochMarkupPercent:0});
    expect(q.freeVariableCostTotal).toBe(200);
    expect(q.groupOperationalCostPerPayingPax).toBe(50);
    expect(q.costPerPayingPax.doubleTwin).toBe(160);
  });
});
describe("Admin quotation workspace",()=>{
  it("renders a single form with six panels and one explicit draft action",()=>{
    const html=renderToStaticMarkup(createElement(QuoteCreateForm,{tours:[tour],agents:[],guided:true,initialTourId:tour.id}));
    expect(html).toContain("Scandinavia");
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html.match(/>Save Draft<\/button>/g)).toHaveLength(1);
    expect(html).toContain("Under review");
    expect(html).toContain("Show full form");
    expect(html).toContain("Provisional figures");
  });
  it("does not research without a valid paying count",()=>{
    const html=renderToStaticMarkup(createElement(EpochQuotePreparation,{tour,groupSize:3,invalidPayers:true,startDate:stay.checkIn,endDate:stay.checkOut,currency:"EUR",onApply:vi.fn()}));
    expect(html).toMatch(/<button[^>]+disabled/);
  });
  it("retains edit and update controls without proposal actions",()=>{
    const html=renderToStaticMarkup(createElement(QuoteCreateForm,{tours:[tour],agents:[],mode:"edit"}));
    expect(html).toContain("Update Draft");
    expect(html).not.toContain("Prepare quote draft");
  });
  it("denies a non-admin before loading quotations",async()=>{
    mocks.session.mockResolvedValueOnce({user:{role:"AGENT"}});
    await expect(QuotePage({searchParams:Promise.resolve({prepare:"epoch-ai"})})).rejects.toThrow("/admin-login");
    expect(mocks.tours).not.toHaveBeenCalled();
  });
  it("routes to an existing request draft",async()=>{
    mocks.session.mockResolvedValueOnce({user:{role:"ADMIN"}});
    mocks.tours.mockResolvedValue([]);
    mocks.request.mockResolvedValueOnce({quotes:[{id:"prior"}]});
    await expect(QuotePage({searchParams:Promise.resolve({requestId:"request",prepare:"epoch-ai"})})).rejects.toThrow("/admin/quotes/prior/edit");
  });
  it.each([true,false])("distinguishes the guided link from ordinary creation (%s)",async guided=>{
    mocks.session.mockResolvedValueOnce({user:{role:"ADMIN"}});
    mocks.tours.mockResolvedValue([tour]);mocks.agent.mockResolvedValue([]);
    const html=renderToStaticMarkup(await QuotePage({searchParams:Promise.resolve({tourId:tour.id,prepare:guided?"epoch-ai":undefined})}));
    expect(html.includes("Intelligent Quotation Builder")).toBe(guided);
    expect(html.includes("Show full form")).toBe(guided);
    expect(mocks.agent.mock.calls.at(-1)?.[0].where).toEqual({role:"AGENT",approved:true,status:"ACTIVE"});
  });
});
