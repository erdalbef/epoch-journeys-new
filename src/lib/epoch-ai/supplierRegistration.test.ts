import {afterEach,beforeEach,expect,it,vi} from "vitest";
import {POST} from "@/app/api/admin/epoch-ai/supplier-registration/route";
import {POST as full} from "@/app/api/admin/suppliers/route";
import {typeKeys,suggest,sameIdentity,registration} from "./supplierRegistration";

const m=vi.hoisted(()=>({
  supplierCategory:{findUnique:vi.fn(),findMany:vi.fn(),create:vi.fn()},
  access:vi.fn(),session:vi.fn(),rate:vi.fn(),supplier:{findMany:vi.fn(),create:vi.fn()},transaction:vi.fn(),
}));
vi.mock("server-only",()=>({}));
vi.mock("next-auth",()=>({getServerSession:m.session}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:m.access}));
vi.mock("@/lib/rate-limit",()=>({checkRateLimit:m.rate}));
vi.mock("@/lib/db",()=>({db:{supplierCategory:m.supplierCategory,supplier:m.supplier,$transaction:m.transaction}}));

const draft={category:"",categoryId:"",purpose:"ADMINISTRATION",name:"Acme Office",city:"Lisbon",country:"Portugal",source:"IMPORT",type:"OTHER",
  services:[{name:"Registered office",type:"OTHER"},{name:"Mail handling",type:"OTHER"}]};
const match={id:"s1",name:"Acme-Office",type:"DMC",city:"Lisbon",country:"Portugal",code:"CRM-1",
  legalName:"Acme Limitada",status:"BLACKLISTED"};
const origin="https://example.invalid";
const review={action:"review",draft};
const send=(body:unknown=review,from=origin,route=POST)=>route(new Request(origin+"/api/admin/epoch-ai/supplier-registration",{
  method:"POST",body:JSON.stringify(body),headers:{"Content-Type":"application/json",origin:from},
}));
async function approve(){return {...await (await send()).json(),action:"approve",approveCategory:false,approval:"REGISTER_INACTIVE_SUPPLIER"};}
beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubEnv("NEXTAUTH_SECRET","unit-test-only");
  m.access.mockResolvedValue(null);
  m.session.mockResolvedValue({user:{id:"actor",role:"ADMIN"}});
  m.rate.mockReturnValue({allowed:true});
  m.supplier.findMany.mockResolvedValue([]);
  m.supplier.create.mockResolvedValue({id:"s2",name:draft.name,status:"INACTIVE"});
  m.supplierCategory.findUnique.mockResolvedValue(null);
  m.supplierCategory.create.mockResolvedValue({id:"category1"});
  m.transaction.mockImplementation(fn=>fn({supplier:m.supplier,supplierCategory:m.supplierCategory}));
});
afterEach(()=>{vi.unstubAllEnvs();vi.useRealTimers();});

it.each(typeKeys)("allows %s for review without writing",async type=>{
  const r=await send({...review,draft:{...draft,type}});
  expect(r.status).toBe(200);
  expect((await r.json()).token).toHaveLength(64);
  expect(m.transaction).not.toHaveBeenCalled();
  expect(m.supplier.create).not.toHaveBeenCalled();
});
it("matches accents, names, locations and codes across supplier types",()=>{
  expect(sameIdentity({name:"ACMÉ OFFICE"},match)).toBe(true);
  expect(sameIdentity({name:"Acme Limitada"},match)).toBe(true);
  expect(sameIdentity({name:"Acme Office",city:"Porto"},match)).toBe(false);
  expect(sameIdentity({name:"Different",code:"crm-1",city:"Porto"},match)).toBe(true);
  expect(sameIdentity({name:"İzmir"},{name:"Izmir"})).toBe(true);
  expect(sameIdentity({name:"ABC"},{name:"XYZ"})).toBe(false);
});
it("retains ambiguity and suggests categories from service text",()=>{
  expect(suggest("coach with local guide").type).toBe("OTHER");
  expect(suggest("coach with driver").type).toBe("TRANSPORT");
  expect(suggest("registered office").purpose).toBe("ADMINISTRATION");
  expect(suggest("headsets").category).toBe("Audio equipment");
  expect(suggest("unknown").category).toBe("");
});
it("rejects duplicate services and forged status or rates",()=>{
  for(const patch of [{name:"..."},{services:[]},{services:[draft.services[0],{name:"Registered-Office",type:"OTHER"}]},
    {services:[{name:"Service",type:"BAD"}]},{status:"ACTIVE"},{rates:10},{name:"a\nb"}]){
    expect(registration.safeParse({...draft,...patch}).success).toBe(false);
  }
});
it("fails closed on access, identity, origin, rate, size and configuration failures",async()=>{
  m.access.mockResolvedValueOnce(new Response(null,{status:403}));
  expect((await send()).status).toBe(403);
  expect((await send(review,"https://other.invalid")).status).toBe(403);
  m.session.mockResolvedValueOnce(null);
  expect((await send()).status).toBe(403);
  m.rate.mockReturnValueOnce({allowed:false});
  expect((await send()).status).toBe(429);
  expect((await send({padding:"x".repeat(25000)})).status).toBe(413);
  vi.stubEnv("NEXTAUTH_SECRET","");
  expect((await send()).status).toBe(503);
  expect(m.supplier.findMany).not.toHaveBeenCalled();
  expect(m.supplier.create).not.toHaveBeenCalled();
});
it("returns limited existing records without a token, including blacklisted matches",async()=>{
  m.supplier.findMany.mockResolvedValue([match]);
  const body=await (await send()).json();
  expect(body.matches[0].status).toBe("BLACKLISTED");
  expect(body.matches[0].legalName).toBeUndefined();
  expect(body.matches[0].code).toBeUndefined();
  expect(body.token).toBeUndefined();
});
it("requires exact unexpired approval tied to the administrator",async()=>{
  vi.useFakeTimers({toFake:["Date"]});
  const data=await approve();
  expect((await send({...data,approval:""})).status).toBe(400);
  expect((await send({...data,draft:{...draft,name:"Different"}})).status).toBe(409);
  m.session.mockResolvedValueOnce({user:{id:"someone-else"}});
  expect((await send(data)).status).toBe(409);
  vi.setSystemTime(Date.now()+600001);
  expect((await send(data)).status).toBe(409);
  expect(m.transaction).not.toHaveBeenCalled();
});
it("rechecks before saving and rejects a concurrent duplicate",async()=>{
  const data=await approve();
  m.supplier.findMany.mockResolvedValue([match]);
  expect((await send(data)).status).toBe(409);
  expect(m.transaction.mock.calls[0][1]).toEqual({isolationLevel:"Serializable"});
  expect(m.supplier.create).not.toHaveBeenCalled();
});
it("creates inactive services with the supplier in one write after approval",async()=>{
  const data=await approve();
  expect((await send(data)).status).toBe(201);
  const created=m.supplier.create.mock.calls[0][0].data;
  expect(created).toMatchObject({status:"INACTIVE",preferred:false,name:draft.name,
    services:{create:draft.services.map(s=>({...s,isActive:false}))}});
  expect(created.registration.create).toMatchObject({actor:{connect:{id:"actor"}},source:"IMPORT",
    purpose:"ADMINISTRATION",snapshot:{status:"INACTIVE",servicesActive:false}});
  expect(m.supplier.create).toHaveBeenCalledTimes(1);
});
it("requires a fresh review on transaction conflicts",async()=>{
  const data=await approve();
  m.transaction.mockRejectedValueOnce({code:"P2034"});
  expect((await send(data)).status).toBe(409);
});
it("guards full registration against duplicate legal names and defaults to inactive",async()=>{
  m.supplier.findMany.mockResolvedValueOnce([match]);
  expect((await send({name:"Acme Limitada",type:"GUIDE"},origin,full)).status).toBe(409);
  expect(m.supplier.create).not.toHaveBeenCalled();
  expect((await send({name:"Different",type:"GUIDE"},origin,full)).status).toBe(201);
  expect(m.supplier.create.mock.calls[0][0].data.status).toBe("INACTIVE");
});

const custom={...review,draft:{...draft,category:"Office services"}};
async function propose(){
  return {...await (await send(custom)).json(),action:"approve",approveCategory:true,approval:"REGISTER_INACTIVE_SUPPLIER"};
}
it("requires explicit approval for a new category and links the audit record",async()=>{
  const data=await propose();
  expect(m.supplierCategory.create).not.toHaveBeenCalled();
  expect((await send({...data,approveCategory:false})).status).toBe(400);
  expect(m.transaction).not.toHaveBeenCalled();
  expect((await send(data)).status).toBe(201);
  expect(m.supplierCategory.create.mock.calls[0][0].data).toEqual({name:"Office services",nameKey:"officeservices",createdById:"actor"});
  expect(m.supplier.create.mock.calls[0][0].data.registration.create.category.connect.id).toBe("category1");
});
it("reuses a normalized existing category without creating another",async()=>{
  m.supplierCategory.findUnique.mockResolvedValue({id:"cat2",name:"Office Services"});
  const data=await propose();
  expect(data.draft.categoryId).toBe("cat2");
  expect(data.draft.category).toBe("Office Services");
  expect((await send({...data,approveCategory:false})).status).toBe(201);
  expect(m.supplierCategory.create).not.toHaveBeenCalled();
});
it("rejects a category created by someone else after review",async()=>{
  const data=await propose();
  m.supplierCategory.findUnique.mockResolvedValue({id:"cat2",name:"Office services"});
  expect((await send(data)).status).toBe(409);
  expect(m.supplier.create).not.toHaveBeenCalled();
});
it("refuses reserved, stale or mismatched categories",async()=>{
  for(const category of ["Hotel","TOUR_MANAGER","guides","Church / Shrine","***"]){
    expect((await send({...review,draft:{...draft,category}})).status).toBe(400);
  }
  expect((await send({...review,draft:{...custom.draft,type:"FERRY"}})).status).toBe(400);
  expect((await send({...review,draft:{...custom.draft,categoryId:"catx"}})).status).toBe(409);
});
it("lists category names and IDs without any write",async()=>{
  m.supplierCategory.findMany.mockResolvedValue([{id:"one",name:"Printing"}]);
  const body=await (await send({action:"categories"})).json();
  expect(body.categories[0].name).toBe("Printing");
  expect(m.transaction).not.toHaveBeenCalled();
});
