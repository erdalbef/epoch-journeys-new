import "server-only";
import { db } from "@/lib/db";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/authOptions";
import { redirect, notFound } from "next/navigation";
import { readHotelProcurementSchedule } from "@/lib/epoch-ai/hotelProcurementSchedule";
import { field, iso, items, modules, programme, recordFilter, resolveScope, safeBrochure, dailyRows } from "./plan";

export async function requireOperator(){
  const session=await getServerSession(authOptions);
  if(session?.user?.role!=="ADMIN")redirect("/admin-login");
}
export async function readDashboard(id:string,key:string) {
  await requireOperator();
  const tour=await db.tour.findUnique({where:{id},select:{
    id:true,title:true,tourCode:true,duration:true,destinations:true,itinerary:true,overviewItinerary:true,
    massIncluded:true,brochureUrl:true,hotelProcurementSchedule:true,
    _count:{select:{hotelInquiries:true}},
    departureDates:{select:{id:true,date:true,status:true},orderBy:[{date:"asc"},{id:"asc"}]},
    bookings:{where:{status:{notIn:["CANCELLED","WAITLIST"]}},orderBy:{bookingNumber:"asc"},
      select:{id:true,bookingReference:true,departureDateId:true,departureDateSnapshot:true,travelStartDateSnapshot:true}},
  }});
  if(!tour)notFound();
  const scope=resolveScope(key,tour.departureDates,tour.bookings);
  if(!scope)notFound();
  const where=recordFilter(id,scope);
  const [groups,masses,payables,files]=await Promise.all([
    scope.ids.length?db.booking.findMany({
      where:{id:{in:scope.ids},tourId:id,departureDateId:scope.departure,status:{notIn:["CANCELLED","WAITLIST"]}},
      orderBy:{bookingNumber:"asc"},select:{
        id:true,bookingReference:true,groupName:true,agencyNameSnapshot:true,status:true,numberOfGuests:true,finalPax:true,
        roomingListDeadline:true,travelStartDateSnapshot:true,travelEndDateSnapshot:true,
        paymentSchedules:{where:{status:{in:["PENDING","PARTIALLY_PAID","OVERDUE"]}},select:{dueDate:true,title:true}},
        operationControl:{select:{hotelItems:true,transportItems:true,massItems:true,restaurantItems:true,guideItems:true,
          ticketItems:true,paymentItems:true,documentItems:true,emergencyItems:true,flightItems:true,trainItems:true,
          tourManagerInfo:true,headsetInfo:true,dailyItinerary:true,roomingList:true}},
        _count:{select:{passengers:true}},
      }
    }):[],
    db.massArrangement.findMany({where,orderBy:{massDate:"asc"},select:{
      churchName:true,city:true,massDate:true,massTime:true,status:true,bookingId:true}}),
    db.supplierPayable.findMany({where:{...where,approvalStatus:"APPROVED",cancelledAt:null,
      paymentStatus:{in:["UNPAID","PARTIALLY_PAID","OVERDUE"]},balance:{gt:0}},
      orderBy:{dueDate:"asc"},select:{id:true,title:true,dueDate:true,currency:true,balance:true}}),
    db.financeDocument.count({where})
  ]);
  if(groups.length!==scope.ids.length)notFound();
  // Read only counts for identity and room coverage, never passenger details.
  const byBooking={bookingId:{in:scope.ids}};
  const [incomplete,unassigned,noEmergency]=scope.ids.length?await Promise.all([
    db.passenger.groupBy({by:["bookingId"],where:{...byBooking,OR:[
      {passportNumber:null},{passportNumber:""},{passportExpiry:null},
      ...(scope.start?[{passportExpiry:{lt:new Date(scope.start)}}]:[])
    ]},_count:{_all:true}}),
    db.passenger.groupBy({by:["bookingId"],where:{...byBooking,OR:[{roomAssignmentId:null},{roomAssignment:{status:"DRAFT"}}]},_count:{_all:true}}),
    db.passenger.groupBy({by:["bookingId"],where:{...byBooking,OR:[
      {emergencyContactName:null},{emergencyContactName:""},{emergencyContactPhone:null},{emergencyContactPhone:""}]},_count:{_all:true}})
  ]):[[],[],[]];
  const today=new Date().toLocaleDateString("sv-SE",{timeZone:"Europe/Istanbul"});
  const source=tour.itinerary?.trim()||tour.overviewItinerary?.trim()||"";
  const plan=programme(source,tour.duration,scope.start);
  const bookings=groups.map(b=>{
    const c=b.operationControl;
    return {id:b.id,reference:b.bookingReference,group:b.groupName,agency:b.agencyNameSnapshot,status:b.status,
      pax:b.finalPax??b.numberOfGuests,records:b._count.passengers,
      passports:incomplete.find(row=>row.bookingId===b.id)?._count._all??0,
      rooms:unassigned.find(row=>row.bookingId===b.id)?._count._all??0,
      emergency:noEmergency.find(row=>row.bookingId===b.id)?._count._all??0,
      manager:field(c?.tourManagerInfo,"name"),audio:field(c?.headsetInfo,"provider"),days:dailyRows(c?.dailyItinerary),
      start:iso(b.travelStartDateSnapshot),end:iso(b.travelEndDateSnapshot),
      rows:modules.flatMap(([code,label,anchor])=>items(c?.[anchor]).map(row=>({...row,code,label,anchor}))),
      deadlines:[...b.paymentSchedules.map(p=>({date:iso(p.dueDate),label:"Booking payment · "+p.title})),
        ...(b.roomingListDeadline&&!c?.roomingList?[{date:iso(b.roomingListDeadline),label:"Rooming list review"}]:[])]
    };
  });
  const stays=readHotelProcurementSchedule(tour.hotelProcurementSchedule)?.stays;
  const deadlines=[
    ...bookings.flatMap(b=>b.deadlines.map(d=>({...d,label:b.reference+" · "+d.label,href:"/admin/bookings/"+encodeURIComponent(b.id)}))),
    ...payables.flatMap(p=>p.dueDate?[{date:iso(p.dueDate),label:"Supplier payment · "+p.title,href:"/admin/supplier-payables/"+encodeURIComponent(p.id)}]:[]),
  ].sort((a,b)=>a.date.localeCompare(b.date));
  return {id,title:tour.title,code:tour.tourCode,duration:tour.duration,destinations:tour.destinations,
    brochure:safeBrochure(tour.brochureUrl),massIncluded:tour.massIncluded,source,plan,scope,today,bookings,deadlines,
    departures:tour.departureDates.map(d=>({...d,date:iso(d.date)})),
    privateGroups:tour.bookings.filter(b=>!b.departureDateId).map(b=>({id:b.id,reference:b.bookingReference,date:iso(b.travelStartDateSnapshot??b.departureDateSnapshot)})),
    stays:stays??[],badSchedule:!!tour.hotelProcurementSchedule&&!stays,inquiries:tour._count.hotelInquiries,
    masses:masses.map(m=>({...m,massDate:iso(m.massDate)})),files,
    payables:payables.map(p=>({...p,balance:p.balance.toFixed(2),dueDate:iso(p.dueDate)}))};
}
export type Dashboard=Awaited<ReturnType<typeof readDashboard>>;
