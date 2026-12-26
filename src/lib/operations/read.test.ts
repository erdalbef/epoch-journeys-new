import { beforeEach, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import EpochAI from "@/app/(admin)/admin/epoch-ai/page";
import HotelPage from "@/app/(admin)/admin/epoch-ai/hotel-procurement/[id]/page";
import ChurchPage from "@/app/(admin)/admin/epoch-ai/church-planning/[id]/page";
import ChurchDirectory from "@/app/(admin)/admin/epoch-ai/church-planning/page";
import { stayIndex, readDashboard } from "./read";
import TourDashboard from "@/components/admin/operations/TourDashboard";
import Index from "@/app/(admin)/admin/operations/page";
const m=vi.hoisted(()=>({hotels:vi.fn(),session:vi.fn(),tour:vi.fn(),list:vi.fn(),groups:vi.fn(),masses:vi.fn(),pay:vi.fn(),files:vi.fn(),titles:vi.fn(),evidence:vi.fn(),passengers:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("next-auth",()=>({getServerSession:m.session}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn(),replace:vi.fn()}),redirect:()=>{throw Error("login");},notFound:()=>{throw Error("unknown");}}));
vi.mock("@/lib/db",()=>({db:{supplier:{findMany:m.hotels},tour:{findUnique:m.tour,findMany:m.list},booking:{findMany:m.groups},massArrangement:{findMany:m.masses},
  supplierPayable:{findMany:m.pay},supplierCommercialEvidence:{count:m.evidence},financeDocument:{count:m.files,findMany:m.titles},passenger:{groupBy:m.passengers}}}));
const date=new Date("2027-09-05");
const tour={id:"t",title:"Scandinavia",tourCode:"TEST",duration:2,destinations:["Stockholm"],massIncluded:true,
  itinerary:"Day 1 – Stockholm\nCoach transfer and Mass.\nDay 2 – Stockholm\nDinner",_count:{hotelInquiries:2},
  departureDates:[{id:"a",date,status:"AVAILABLE"},{id:"b",date,status:"AVAILABLE"}],
  bookings:[{id:"g",departureDateId:"a"},{id:"other",departureDateId:"b"}]};
const group={id:"g",status:"CONFIRMED",bookingReference:"B-1",numberOfGuests:20,finalPax:21,
  paymentSchedules:[{title:"Deposit",dueDate:date}],roomingListDeadline:new Date("2027-08-01"),
  _count:{passengers:18},operationControl:{hotelItems:[{name:"Hotel",confirmed:true}],massItems:[{name:"Private Mass",confirmed:false}],
    emergencyItems:[{name:"private-contact",contactInfo:"do not disclose"}],dailyItinerary:[{dayNumber:"1",title:"Stockholm"}]}};
beforeEach(()=>{
  vi.clearAllMocks();m.session.mockResolvedValue({user:{role:"ADMIN"}});m.tour.mockResolvedValue(tour);
  m.groups.mockResolvedValue([group]);m.pay.mockResolvedValue([]);m.masses.mockResolvedValue([]);
  m.files.mockResolvedValue(0);m.titles.mockResolvedValue([]);m.evidence.mockResolvedValue(0);m.passengers.mockResolvedValue([]);
});
it.each([null,"STAFF","AGENT",undefined])("blocks unauthorized role %s before queries",async role=>{
  m.session.mockResolvedValue(role?{user:{role}}:null);
  await expect(readDashboard("t","tour")).rejects.toThrow("login");
  await expect(Index({searchParams:Promise.resolve({})})).rejects.toThrow("login");
  expect(m.tour).not.toHaveBeenCalled();expect(m.list).not.toHaveBeenCalled();
});
it("rejects an unknown departure before loading related data",async()=>{
  await expect(readDashboard("t","d-foreign")).rejects.toThrow("unknown");
  expect(m.passengers).not.toHaveBeenCalled();expect(m.groups).not.toHaveBeenCalled();expect(m.masses).not.toHaveBeenCalled();
});
it("does not load booking or identity data on the master plan",async()=>{
  const d=await readDashboard("t","tour");
  expect(d.bookings).toHaveLength(0);
  expect(m.groups).not.toHaveBeenCalled();expect(m.passengers).not.toHaveBeenCalled();
  expect(m.tour.mock.calls[0][0].select.bookings.where.status.notIn).toEqual(["CANCELLED","WAITLIST"]);
});
it("filters group data, sorts deadlines and queries passenger counts only",async()=>{
  const d=await readDashboard("t","d-a");
  expect(d.bookings[0].pax).toBe(21);expect(d.deadlines.map(d=>d.date)).toEqual(["2027-08-01","2027-09-05"]);
  expect(m.groups.mock.calls[0][0].where).toMatchObject({tourId:"t",departureDateId:"a",id:{in:["g"]}});
  expect(m.passengers).toHaveBeenCalledTimes(3);
  for(const [q] of m.passengers.mock.calls){
    expect(q.by).toEqual(["bookingId"]);expect(q.where.bookingId.in).toEqual(["g"]);expect(q._count).toEqual({_all:true});
    expect(q.select).toBeUndefined();
  }
});
it("fails closed if a booking moves while loading",async()=>{
  m.groups.mockResolvedValueOnce([]);
  await expect(readDashboard("t","d-a")).rejects.toThrow("unknown");
});
it.each(["overview","services","daily","check","hotels","mass","transport","meals","guides","visits","people","manager","documents","finance","emergency","audio","water","trains","flights"])("renders %s with the selected scope and without emergency contact details",async view=>{
  const data=await readDashboard("t","d-a");
  const html=renderToStaticMarkup(createElement(TourDashboard,{data,view}));
  expect(html).toContain("Scandinavia");expect(html).toContain("scope=d-a");expect(html).not.toMatch(/private-contact|do not disclose/);
  if(view==="people")expect(html).toContain("3 missing pilgrim records");
  if(view==="mass"){
    expect(html).toContain("/admin/epoch-ai/church-planning/t?scope=d-a");
    expect(html).not.toMatch(/Suggest a church|href="\/admin\/mass-arrangements/);
  }
  if(view==="hotels")expect(html).toContain("hotel-procurement/t");
});

const revision="5f5d8d90-e5e6-4d61-9270-11de1956aa53";
const stay={city:"Stockholm",country:"Sweden",checkIn:"2027-09-05",checkOut:"2027-09-06",rooms:20,massRoom:false};

it.each(["tour","d-a"])("keeps the finance view within %s and omits global destinations",async scope=>{
  m.titles.mockResolvedValue([{title:"Linked invoice",type:"INVOICE",documentDate:date}]);
  m.files.mockResolvedValue(1);
  const data=await readDashboard("t",scope,"finance");
  const html=renderToStaticMarkup(createElement(TourDashboard,{data,view:"finance"}));
  expect(html).toContain("Linked invoice");
  expect(html).not.toContain('href="/admin/finance');
  const q=m.titles.mock.calls[0][0];
  expect(q.select).toEqual({title:true,type:true,documentDate:true});
  expect(q.where).toEqual(m.files.mock.calls[0][0].where);
  if(scope==="tour")expect(q.where).toEqual({tourId:"t",bookingId:null,departureDateId:null});
  else {
    expect(q.where.AND[1].OR).toContainEqual({bookingId:{in:["g"]},departureDateId:"a"});
    expect(JSON.stringify(q.where)).not.toContain("other");
  }
});
it("keeps a separate group out of shared finances",async()=>{
  m.tour.mockResolvedValue({...tour,bookings:[{id:"g",departureDateId:null,travelStartDateSnapshot:date},...tour.bookings.slice(1)]});
  await readDashboard("t","b-g","finance");
  expect(m.titles.mock.calls[0][0].where.AND[1].OR).toEqual([{bookingId:{in:["g"]},departureDateId:null}]);
});
it("does not request document titles or shared offer counts for a dated overview",async()=>{
  await readDashboard("t","d-a");expect(m.titles).not.toHaveBeenCalled();expect(m.evidence).not.toHaveBeenCalled();
});
it("includes manual and inquiry-linked evidence and excludes superseded or rejected records",async()=>{
  const data=await readDashboard("t","tour");
  expect(data.inquiries).toBe(2);expect(data.offerRecords).toBe(0);
  expect(m.evidence.mock.calls[0][0].where).toMatchObject({
    acceptanceStatus:{notIn:["SUPERSEDED","REJECTED"]},
    OR:[{hotelInquiry:{tourId:"t"},manualHotelTourId:null},{manualHotelTourId:"t",hotelInquiryId:null},{manualHotelTourId:"t",hotelInquiry:{tourId:"t"}}]
  });
});
it.each(["-1","00","0.3","2","1",""])("rejects invalid or ferry stay %s",index=>{
  expect(()=>stayIndex({stay:index,revision},revision,[{},{ferry:{}}])).toThrow("unknown");
});
it("rejects an outdated schedule even if the position still exists",()=>{
  expect(()=>stayIndex({stay:"0",revision},"changed",[{}])).toThrow("unknown");
  expect(()=>stayIndex({stay:"0"},revision,[{}])).toThrow("unknown");
  expect(stayIndex({},revision,[{}])).toBeUndefined();
});
it("opens the selected church stay with public location and date, without commencing research",async()=>{
  m.tour.mockResolvedValue({...tour,hotelProcurementSchedule:{revision,stays:[stay]}});
  const html=renderToStaticMarkup(await ChurchPage({params:Promise.resolve({id:"t"}),searchParams:Promise.resolve({scope:"d-a",stay:"0",revision})}));
  for(const text of ["Suggest a church",'value="Stockholm"','value="Sweden"','value="2027-09-05"',"scope=d-a&amp;view=mass","scope=d-a&amp;stay=0&amp;revision="+revision])expect(html).toContain(text);
  expect(html).not.toContain("private-contact");
});
it("rejects church requests from unauthorized users and unrelated bookings",async()=>{
  const open=()=>ChurchPage({params:Promise.resolve({id:"t"}),searchParams:Promise.resolve({scope:"b-foreign"})});
  m.session.mockResolvedValueOnce(null);
  await expect(open()).rejects.toThrow("login");
  expect(m.tour).not.toHaveBeenCalled();
  await expect(open()).rejects.toThrow("unknown");
  expect(m.files).not.toHaveBeenCalled();
});
it("preserves the church workspace through tour selection",async()=>{
  m.list.mockResolvedValue([{...tour,_count:{bookings:0,departureDates:2}}]);
  const html=renderToStaticMarkup(await ChurchDirectory({searchParams:Promise.resolve({})}));
  expect(html).toContain("/admin/epoch-ai/church-planning/t?scope=d-a");
});
it("retains the document view on the tour and departure links",async()=>{
  m.list.mockResolvedValue([{...tour,_count:{bookings:0,departureDates:2}}]);
  const html=renderToStaticMarkup(await Index({searchParams:Promise.resolve({view:"documents"})}));
  expect(html).toContain("/admin/operations/t?view=documents&amp;scope=d-a");
});

it.each([["suppliers","/admin/epoch-ai/church-planning"],["planning","/admin/quotes/new?prepare=epoch-ai"],["documents","/admin/operations?view=documents"],["finance","/admin/finance/intelligent-import"]])("opens the %s tools from Epoch AI",async(section,href)=>{
  const html=renderToStaticMarkup(await EpochAI({searchParams:Promise.resolve({section})}));
  expect(html).toContain('href="'+href+'"');
});
it("selects the linked stay in Hotel Procurement and preserves the return scope",async()=>{
  const stays=[stay,{...stay,city:"Oslo",country:"Norway",checkIn:"2027-09-06",checkOut:"2027-09-07"}];
  m.tour.mockResolvedValue({...tour,hotelProcurementSchedule:{revision,stays}});
  m.hotels.mockResolvedValue([]);
  const html=renderToStaticMarkup(await HotelPage({params:Promise.resolve({id:"t"}),searchParams:Promise.resolve({scope:"d-a",stay:"1",revision})}));
  expect(html).toContain("/admin/operations/t?scope=d-a&amp;view=hotels");
  expect(html).toMatch(/aria-pressed="true"[^>]*>Oslo</);
  expect(html).toContain("/admin/epoch-ai/church-planning/t?scope=d-a&amp;stay=1&amp;revision="+revision);
});
it("rejects invalid return scope before listing suppliers",async()=>{
  await expect(HotelPage({params:Promise.resolve({id:"t"}),searchParams:Promise.resolve({scope:"d-foreign"})})).rejects.toThrow("unknown");
  expect(m.hotels).not.toHaveBeenCalled();
});
