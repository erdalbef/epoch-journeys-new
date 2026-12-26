import { beforeEach, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readDashboard } from "./read";
import TourDashboard from "@/components/admin/operations/TourDashboard";
import Index from "@/app/(admin)/admin/operations/page";
const m=vi.hoisted(()=>({session:vi.fn(),tour:vi.fn(),list:vi.fn(),groups:vi.fn(),masses:vi.fn(),pay:vi.fn(),files:vi.fn(),passengers:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("next-auth",()=>({getServerSession:m.session}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("next/navigation",()=>({redirect:()=>{throw Error("login");},notFound:()=>{throw Error("unknown");}}));
vi.mock("@/lib/db",()=>({db:{tour:{findUnique:m.tour,findMany:m.list},booking:{findMany:m.groups},massArrangement:{findMany:m.masses},
  supplierPayable:{findMany:m.pay},financeDocument:{count:m.files},passenger:{groupBy:m.passengers}}}));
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
  m.files.mockResolvedValue(0);m.passengers.mockResolvedValue([]);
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
  if(view==="mass")expect(html).toContain("Suggest a church");
  if(view==="hotels")expect(html).toContain("hotel-procurement/t");
});
