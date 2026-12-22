import {afterEach, beforeEach, expect, it, vi} from "vitest";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {additionalContacts, contactLead, fieldPresent, hotelPhone, missingFields, propertyKey} from "./hotelContactReview";
import {contactEmail, inquiry, type HotelContact} from "./hotelProcurement";
import {parseHotelCrmEntries, type HotelCrmEntry} from "./hotelCrmProfile";
import HotelContactReview from "@/components/admin/epoch-ai/HotelContactReview";
import {POST as enrich} from "@/app/api/admin/suppliers/[id]/hotel-research/route";
import {POST as register} from "@/app/api/admin/epoch-ai/hotel-research/register/route";
import {PENDING_HOTEL_CONTACT_NOTE} from "./hotelResearchRegistration";

const mocks=vi.hoisted(()=>({
  findFirst:vi.fn(), findMany:vi.fn(), update:vi.fn(), updateMany:vi.fn(), create:vi.fn(), createMany:vi.fn(),
  session:vi.fn(), fetch:vi.fn()
}));
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn()})}));
vi.mock("next-auth",()=>({getServerSession:mocks.session}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:async()=>null}));
vi.mock("@/lib/db",()=>({db:{$transaction:async (run:(tx:unknown)=>unknown)=>run({
  supplier:mocks,supplierContact:mocks,$queryRaw:async()=>[{locked:true}]
})}}));

const hotel:HotelContact={id:"hotel-a",name:"Test Hotel",city:"Skopje",country:"North Macedonia",
  preferred:false,email:null,phone:null,contacts:[]};
const sourceUrl="https://hotel.example/contact";
const email:HotelCrmEntry={kind:"email",value:"sales@hotel.example",sourceUrl};
const phone:HotelCrmEntry={kind:"phone",value:"+389 2 000 0000",sourceUrl};
const stay={city:"Skopje",checkIn:"2027-05-15",checkOut:"2027-05-17",rooms:20,massRoom:false};
const origin="https://admin.example";
const request=(body:unknown, from=origin)=>new Request(origin+"/api/admin/",{method:"POST",headers:{origin:from},body:JSON.stringify(body)});
const ctx={params:Promise.resolve({id:hotel.id})};
const approved={approved:true,entries:[email,phone]};
const registration={mode:"verified",name:hotel.name,city:hotel.city,country:hotel.country,hotelStay:stay,
  email:email.value,phone:phone.value,source:sourceUrl,
  adminVerification:{contactChecked:true,facilitiesChecked:false,confirmation:"REGISTER VERIFIED RESEARCH LEAD"}};

beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubGlobal("fetch",mocks.fetch);
  mocks.session.mockResolvedValue({user:{role:"ADMIN",id:"test-admin"}});
  mocks.findFirst.mockResolvedValue(hotel);
  mocks.findMany.mockResolvedValue([]);
  mocks.create.mockResolvedValue({id:hotel.id});
  mocks.updateMany.mockResolvedValue({count:1});
});
afterEach(()=>{vi.unstubAllGlobals();expect(mocks.fetch).not.toHaveBeenCalled();});

it("displays the main supplier number first",()=>{
  expect(hotelPhone({...hotel,phone:phone.value,contacts:[{email:null,isPrimary:true,phone:"another"}]})).toBe(phone.value);
});
it("falls back to the primary contact number",()=>{
  expect(hotelPhone({...hotel,contacts:[{email:null,isPrimary:false,phone:"other"},{email:null,isPrimary:true,phone:phone.value}]})).toBe(phone.value);
});
it("displays a research contact without making it a recipient",()=>{
  const h={...hotel,contacts:[{email:email.value,notes:"Public source: "+sourceUrl,isPrimary:false}]};
  expect(contactEmail(h)).toBe("");
  expect(additionalContacts(h,"")).toEqual([email.value]);
});
it("retains the primary recipient and displays the other CRM email once",()=>{
  const h={...hotel,email:email.value,contacts:[{email:"primary@hotel.example",isPrimary:true},{email:email.value,isPrimary:false}]};
  expect(contactEmail(h)).toBe("primary@hotel.example");
  expect(additionalContacts(h,contactEmail(h))).toEqual([email.value]);
});
it("only proposes empty fields",()=>{
  expect(missingFields({...hotel,email:"current@hotel.example"},[email,phone])).toEqual([phone]);
  expect(missingFields(hotel,[{...email,sourceUrl:"http://bad.example/"}])).toEqual([]);
});
it("confirms a particular saved value only after readback",()=>{
  expect(fieldPresent(hotel,email)).toBe(false);
  expect(fieldPresent({...hotel,email:"other@hotel.example"},email)).toBe(false);
  expect(fieldPresent({...hotel,email:email.value},email)).toBe(true);
});
it("flags the two Tirana spellings for review",()=>{
  expect(propertyKey("Tirana International Hotel & Conf Center")).toEqual(propertyKey("Tirana International Hotel & Conference Centre"));
  expect(propertyKey("Tirana International Airport")).not.toEqual(propertyKey("Tirana International Hotel"));
});
it.each([
  ["HUMA Kotor Bay Hotel and Villas","Kotor Bay","Montenegro"],
  ["Hotel Tino Sveti Stefan","Ohrid","North Macedonia"],
  ["Mercure Prishtina City","Pristina","Kosovo"],
  ["Skopje Marriott Hotel","Skopje","North Macedonia"],
  ["Tirana International Hotel & Conf Center","Tirana","Albania"],
])("limits the public suggestion for %s to the matching property",(name,city,country)=>{
  const lead=contactLead({name,city,country})!;
  expect(lead.email).not.toBe("groups@humahotel.me");
  expect(parseHotelCrmEntries([{kind:"phone",value:lead.phone,sourceUrl:lead.sourceUrl},{kind:"email",value:lead.email,sourceUrl:lead.sourceUrl}])).toHaveLength(2);
  expect(contactLead({name,city,country:"Italy"})).toBeUndefined();
  expect(contactLead({name,city:"Rome",country})).toBeUndefined();
});
it("renders an unsaved proposal with a CRM approval button",()=>{
  const html=renderToStaticMarkup(createElement(HotelContactReview,{hotel,email,phone,entries:[],loading:false,partial:false,disabled:false,onResearch:vi.fn()}));
  expect(html).toContain("Approve &amp; save to Supplier CRM");
  expect(html).toContain("/admin/suppliers/hotel-a");
  expect(html).not.toContain("Confirmed in Supplier CRM");
  expect(mocks.update).not.toHaveBeenCalled();
});
it("creates a new inactive hotel with reviewed values in the supplier and contacts",async()=>{
  expect((await register(request(registration))).status).toBe(201);
  expect(mocks.create.mock.calls[0][0].data).toMatchObject({status:"INACTIVE",email:email.value,phone:phone.value,contacts:{create:[{email:email.value,phone:phone.value}]}});
});
it("uses the existing id for a pending lead",async()=>{
  mocks.findMany.mockResolvedValue([{...hotel,status:"INACTIVE",notes:PENDING_HOTEL_CONTACT_NOTE}]);
  expect(await (await register(request(registration))).json()).toMatchObject({supplierId:hotel.id,contactCompleted:true});
  expect(mocks.updateMany.mock.calls[0][0]).toMatchObject({where:{id:hotel.id},data:{email:email.value,phone:phone.value}});
  expect(mocks.create).not.toHaveBeenCalled();
});
it("routes a duplicate to the existing record and writes only after separate approval",async()=>{
  mocks.findMany.mockResolvedValue([hotel]);
  expect(await (await register(request(registration))).json()).toMatchObject({alreadyExists:true,contactCompleted:false});
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(await (await enrich(request(approved),ctx)).json()).toEqual({saved:2});
  expect(mocks.update.mock.calls[0][0]).toMatchObject({where:{id:hotel.id},data:{email:email.value,phone:phone.value,notes:expect.stringContaining(sourceUrl)}});
});
it("protects an existing email when only phone is missing",async()=>{
  mocks.findFirst.mockResolvedValue({...hotel,email:"protected@hotel.example"});
  expect(await (await enrich(request(approved),ctx)).json()).toEqual({saved:1});
  const {data}=mocks.update.mock.calls[0][0];
  expect(data.phone).toEqual(phone.value);
  expect(data).not.toHaveProperty("email");
});
it("does not repeat a completed save",async()=>{
  mocks.findFirst.mockResolvedValue({...hotel,email:email.value,phone:phone.value});
  expect(await (await enrich(request(approved),ctx)).json()).toEqual({saved:0});
  expect(mocks.update).not.toHaveBeenCalled();
});
it("preserves approval, origin, role, supplier type and evidence guards",async()=>{
  expect((await enrich(request({...approved,approved:false}),ctx)).status).toBe(400);
  expect((await enrich(request(approved,"https://other.example"),ctx)).status).toBe(403);
  expect((await enrich(request({approved:true,entries:[{...email,sourceUrl:"http://example.com"}]}),ctx)).status).toBe(400);
  mocks.findFirst.mockResolvedValue(null);
  expect((await enrich(request(approved),ctx)).status).toBe(404);
  expect(mocks.findFirst.mock.calls[0][0].where.type).toBe("HOTEL");
  mocks.session.mockResolvedValue({user:{role:"AGENT"}});
  expect((await enrich(request(approved),ctx)).status).toBe(403);
  expect(mocks.update).not.toHaveBeenCalled();
});
it("retains the quotation template and conditional hotel Mass request",()=>{
  expect(inquiry(stay,hotel.name).body).not.toContain("private meeting room");
  expect(inquiry({...stay,massRoom:true},hotel.name).body).toContain("private meeting room");
});
