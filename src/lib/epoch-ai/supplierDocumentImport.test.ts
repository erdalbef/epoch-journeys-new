import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/admin/epoch-ai/supplier-import/route";
import { differences, draftSchema, empty, hotelTerms, scheduleRows, validateImport, warnings, type Draft, type Prior } from "./supplierDocumentImport";
import { digest, source } from "./supplierImportServer";
import { hotelOfferTerms } from "./receivedHotelOffer";

const m=vi.hoisted(()=>{
  const models={
    supplier:{findUnique:vi.fn(),findMany:vi.fn()},
    supplierCommercialEvidence:{findFirst:vi.fn(),findMany:vi.fn(),create:vi.fn()},
    supplierContract:{findFirst:vi.fn(),findMany:vi.fn(),create:vi.fn()},
    financeDocument:{create:vi.fn()},tour:{findUnique:vi.fn()},$queryRaw:vi.fn(),
  };
  return {models,transaction:vi.fn(),access:vi.fn(),session:vi.fn(),rate:vi.fn(),fetch:vi.fn(),master:vi.fn(),offer:vi.fn()};
});
vi.mock("server-only",()=>({}));
vi.mock("@/lib/db",()=>({db:{...m.models,$transaction:m.transaction}}));
vi.mock("@/lib/authOptions",()=>({authOptions:{}}));
vi.mock("next-auth",()=>({getServerSession:m.session}));
vi.mock("@/lib/security/requireAdminApiAccess",()=>({requireAdminApiAccess:m.access}));
vi.mock("@/lib/rate-limit",()=>({checkRateLimit:m.rate}));
vi.mock("@/lib/storage/finansFileStorage",()=>({saveFinanceFile:m.offer}));
vi.mock("@/lib/storage/supplierContractFileStorage",()=>({saveSupplierContractFile:m.master}));

const supplier={id:"crm",name:"Example Transport",type:"TRANSPORT",city:"Rome",country:"Italy",status:"ACTIVE"};
const draft:Draft={...empty,supplierName:supplier.name,kind:"OFFER",subject:"May coach",service:"Private bus with driver",
  currency:"EUR",rates:"500 per day",received:"2026-12-22",payments:[],start:"2027-05-08",end:"2027-05-10"};
const scope={tourId:"tour",stay:["Rome",draft.start,draft.end] as [string,string,string]};
const line={kind:"DEPOSIT" as const,wording:"20% due by March",date:"2027-03-01",percent:"20",amount:""};
const confirmation="SAVE_REVIEWED_SUPPLIER_DOCUMENT";
const payload={action:"save",supplierId:"crm",reviewedSupplier:JSON.stringify(supplier),draft:JSON.stringify(draft),body:"Coach 500 per day",confirmation};
const analyze={action:"analyze",body:payload.body,confirmation:"ANALYZE_SOURCE"};
const prior:Prior={key:"e:old",title:"Old",stamp:"abc",terms:{rates:"470 per day"},version:1,contractId:"contract"};
const db=m.models;
const record=()=>db.supplierCommercialEvidence.create.mock.calls[0][0].data;
const contract=()=>db.supplierContract.create.mock.calls[0][0].data;
const origin="https://example.invalid";
const file=new File(["%PDF-1.4 test"],"offer.pdf");
async function send(data:Record<string,string|undefined>,upload?:File,from=origin){
  const form=new FormData();
  Object.entries(data).forEach(([k,v])=>{if(v!==undefined)form.set(k,v);});
  if(upload)form.set("file",upload);
  return POST(new Request(origin+"/api/admin/epoch-ai/supplier-import",{method:"POST",body:form,headers:{origin:from}}));
}
beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubGlobal("fetch",m.fetch);
  vi.stubEnv("OPENAI_API_KEY","mock");
  vi.stubEnv("BLOB_READ_WRITE_TOKEN","mock");
  vi.stubEnv("VERCEL_OIDC_TOKEN","");
  m.access.mockResolvedValue(null);m.session.mockResolvedValue({user:{id:"admin"}});
  m.rate.mockReturnValue({allowed:true});
  m.transaction.mockImplementation(fn=>fn(db));
  db.supplier.findUnique.mockResolvedValue(supplier);
  db.supplierCommercialEvidence.create.mockResolvedValue({id:"evidence"});
  db.supplierContract.create.mockResolvedValue({id:"draft"});
  db.supplierCommercialEvidence.findMany.mockResolvedValue([]);
  db.supplierContract.findMany.mockResolvedValue([]);
  db.tour.findUnique.mockResolvedValue({hotelProcurementSchedule:{revision:"0dc1733a-51f0-4247-a624-7966b0cebead",stays:[
    {city:"Rome",checkIn:draft.start,checkOut:draft.end,rooms:20,massRoom:false}]}});
  const stored={storagePath:"private",originalFileName:"offer.pdf",storedFileName:"stored.pdf",mimeType:"application/pdf",fileSize:file.size};
  m.master.mockResolvedValue(stored);m.offer.mockResolvedValue(stored);
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
it.each(["HOTEL","DMC","TRANSPORT","GUIDE","TOUR_MANAGER","RESTAURANT","CHURCH_SHRINE","ATTRACTION","TICKET_PROVIDER","AIRLINE","CRUISE","FERRY","RAIL","INSURANCE","OTHER"])("records reviewed %s email terms without accepting or activating",async type=>{
  const current={...supplier,type};
  db.supplier.findUnique.mockResolvedValue(current);
  const response=await send({...payload,reviewedSupplier:JSON.stringify(current)});
  expect(response.status).toBe(201);
  expect(record()).toMatchObject({supplierId:"crm",sourceType:"EMAIL_BODY",sourceBody:payload.body,sourceFingerprint:digest(payload.body),
    acceptanceStatus:"NOT_ESTABLISHED",reviewedById:"admin",reviewedTerms:draft,
    events:{create:{actorId:"admin",eventType:"SUPPLIER_DOCUMENT_IMPORTED"}}});
  expect(db.supplierContract.create).not.toHaveBeenCalled();
  expect(m.fetch).not.toHaveBeenCalled();
});
it("keeps linked hotel rate fields compatible with hotel review",async()=>{
  const hotel={...supplier,type:"HOTEL"};
  db.supplier.findUnique.mockResolvedValue(hotel);
  const d={...draft,single:"100 BB",doubleTwin:"130 BB"};
  expect((await send({...payload,scope:JSON.stringify(scope),reviewedSupplier:JSON.stringify(hotel),draft:JSON.stringify(d)})).status).toBe(201);
  expect(record().manualHotelStayKey).toBe(JSON.stringify(scope.stay));
  expect(hotelOfferTerms.parse(record().reviewedTerms)).toEqual(hotelTerms(d));
});
it("refuses a changed stay",async()=>{
  const hotel={...supplier,type:"HOTEL"};
  db.supplier.findUnique.mockResolvedValue(hotel);
  db.tour.findUnique.mockResolvedValue(null);
  expect((await send({...payload,scope:JSON.stringify(scope),reviewedSupplier:JSON.stringify(hotel)})).status).toBe(400);
  expect(db.supplierCommercialEvidence.create).not.toHaveBeenCalled();
});
it("prevents unrelated hotel fields and invalid stay scope",()=>{
  expect(validateImport({...draft,single:"100"},false,null)).toMatch(/hotel/);
  expect(validateImport(draft,false,scope)).toMatch(/stay/);
  expect(validateImport({...draft,start:""},true,scope)).toMatch(/stay/);
});
it("uses private evidence storage for an attached offer with email",async()=>{
  expect((await send(payload,file)).status).toBe(201);
  expect(m.offer).toHaveBeenCalledOnce();
  expect(record().sourceDocumentId).toBe(db.financeDocument.create.mock.calls[0][0].data.id);
  expect(record().sourceBody).toBe(payload.body);
  expect(m.master).not.toHaveBeenCalled();
});
it("creates only a draft and dated payments, preserving relative dates",async()=>{
  const d={...draft,kind:"CONTRACT",payments:[line,{...line,kind:"FINAL_BALANCE",percent:"80",date:"",wording:"2 days before"}]};
  expect((await send({...payload,draft:JSON.stringify(d)},file)).status).toBe(201);
  expect(contract()).toMatchObject({status:"DRAFT",depositPercent:"20",documentUrl:"private",version:1});
  expect(contract().paymentSchedule.create).toHaveLength(1);
  expect(record().contractId).toBe("draft");
  expect(record().reviewedTerms.payments[1].wording).toBe("2 days before");
  expect(m.offer).not.toHaveBeenCalled();
});
it("records an email agreement without fabricating an attachment",async()=>{
  expect((await send({...payload,draft:JSON.stringify({...draft,kind:"CONTRACT"})})).status).toBe(201);
  expect(contract().documentUrl).toBeUndefined();expect(record().sourceBody).toBe(payload.body);
});
it("links amendments to the reviewed contract without replacing it",async()=>{
  db.supplierContract.findFirst.mockImplementation(({where})=>where.id==="old"?{id:"old",version:2,title:"Original",paymentSchedule:[]}:null);
  const old={supplierId:"crm",prior:"c:old"};
  const result=await (await send({...old,action:"previous"})).json();
  expect((await send({...payload,...old,stamp:result.stamp,draft:JSON.stringify({...draft,kind:"AMENDMENT"})})).status).toBe(201);
  expect(contract()).toMatchObject({previousVersionId:"old",version:3,status:"DRAFT"});
});
it("blocks stale or foreign comparisons",async()=>{
  expect((await send({...payload,prior:"e:other",stamp:"invalid"})).status).toBe(400);
  expect(db.supplierCommercialEvidence.findFirst.mock.calls[0][0].where).toEqual({supplierId:"crm",id:"other"});
  expect(m.transaction).not.toHaveBeenCalled();
});
it("requires original contract for amendment",()=>{
  expect(validateImport({...draft,kind:"AMENDMENT"},false,null)).toMatch(/original/);
  expect(validateImport({...draft,kind:"AMENDMENT"},false,null,prior)).toBe("");
});
it("shows added and removed terms and payment differences",()=>{
  const diff=differences({...draft,payments:[line]},{...prior,terms:{rates:"300",payment:"Cash"},payments:[]});
  expect(diff).toEqual(expect.arrayContaining([expect.objectContaining({before:"300",after:draft.rates}),
    expect.objectContaining({before:"Cash",after:""}),expect.objectContaining({label:"Payment schedule"})]));
});
it("distinguishes missing hotel terms and warns on expired dates",()=>{
  expect(warnings({...draft,validTo:"2025-01-01"},supplier,"2026-02-01").join()).toMatch(/passed/);
  expect(warnings(draft,supplier,draft.received).join()).not.toMatch(/Single rate/);
  expect(warnings(draft,{...supplier,type:"HOTEL"},draft.received).join()).toMatch(/Single rate/);
});
it("prepares complete payment rows only",()=>{
  expect(scheduleRows({...draft,payments:[line,{...line,date:""}]})).toEqual([expect.objectContaining({percent:"20",amount:null,warningDays:14,dueDate:new Date(line.date)})]);
});
it.each([{start:"2027-02-29"},{start:"2027-05-11"},{validFrom:"2027-01-02",validTo:"2027-01-01"},{currency:"€"},
  {payments:[{...line,amount:"100"}]},{payments:[{...line,percent:"101"}]},{payments:[line,{...line,percent:"81"}]},
  {payments:[{...line,amount:"-1",percent:""}]},{status:"ACTIVE"}])("rejects invalid draft %#",patch=>{
  expect(draftSchema.safeParse({...draft,...patch}).success).toBe(false);
});
it("requires active admin access",async()=>{
  m.access.mockResolvedValue(new Response("",{status:403}));
  expect((await send(payload)).status).toBe(403);expect(m.transaction).not.toHaveBeenCalled();
});
it("blocks cross-origin requests",async()=>{
  expect((await send(payload,undefined,"https://other.invalid")).status).toBe(403);
});
it.each([{confirmation:""},{body:" "},{draft:"{}"},{supplierId:"../"},{scope:"null"},{reviewedSupplier:"{}"}])("rejects incomplete approval %#",async patch=>{
  expect((await send({...payload,...patch})).status).toBe(400);expect(m.transaction).not.toHaveBeenCalled();
});
it("blocks duplicate files before upload and rechecks under lock",async()=>{
  db.supplierCommercialEvidence.findFirst.mockResolvedValueOnce({id:"existing"});
  expect((await send(payload,file)).status).toBe(409);expect(m.offer).not.toHaveBeenCalled();
  db.supplierCommercialEvidence.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({id:"race"});
  expect((await send(payload)).status).toBe(400);expect(db.supplierCommercialEvidence.create).not.toHaveBeenCalled();
});
it("recognizes renamed files and normalized email line endings",async()=>{
  const a=new FormData(),b=new FormData();
  a.set("body","x\r\ny");b.set("body","x\ny");
  expect((await source(a)).fingerprint).toBe((await source(b)).fingerprint);
  a.set("file",file);b.set("file",file,"changed.pdf");
  expect((await source(a)).fingerprint).toBe((await source(b)).fingerprint);
});
it("rejects invalid document bytes before analysis",async()=>{
  expect((await send(analyze,new File(["abc"],"false.pdf"))).status).toBe(400);
  expect(m.fetch).not.toHaveBeenCalled();
});
it("refuses attachments without private storage",async()=>{
  vi.stubEnv("BLOB_READ_WRITE_TOKEN","");
  expect((await send(payload,file)).status).toBe(400);expect(m.offer).not.toHaveBeenCalled();
});
it("analyzes without CRM disclosure or saving",async()=>{
  m.fetch.mockResolvedValue(Response.json({output_text:JSON.stringify(draft)}));
  expect(await (await send(analyze,file)).json()).toMatchObject({draft});
  const request=JSON.parse(m.fetch.mock.calls[0][1].body);
  expect(request.store).toBe(false);expect(request.input[0].content[1].type).toBe("input_file");
  expect(db.supplier.findUnique).not.toHaveBeenCalled();expect(m.transaction).not.toHaveBeenCalled();expect(m.offer).not.toHaveBeenCalled();
});
it("does not store or trust extra AI fields",async()=>{
  m.fetch.mockResolvedValue(Response.json({output_text:JSON.stringify({...draft,status:"ACTIVE"})}));
  expect((await send(analyze)).status).toBe(400);expect(m.transaction).not.toHaveBeenCalled();
});
it("honors AI rate limits",async()=>{
  m.rate.mockReturnValue({allowed:false});
  expect((await send(analyze)).status).toBe(429);expect(m.fetch).not.toHaveBeenCalled();
});
it("keeps supplier lookup read-only",async()=>{
  db.supplier.findMany.mockResolvedValue([supplier]);
  expect(await (await send({action:"search",q:"Example"})).json()).toEqual({suppliers:[supplier]});
  expect(m.fetch).not.toHaveBeenCalled();expect(m.transaction).not.toHaveBeenCalled();
});
