import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(()=>({ query: vi.fn() }));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/db",()=>({db:{$queryRaw:mocks.query}}));
import { readSupplierLegalEntityHistory } from "./readSupplierLegalEntityHistory";
const stamp="2026-12-16T19:00:00.000Z";
const role={roleAssignmentId:"role",legalEntityId:"entity",role:"INVOICING",roleStatus:"DRAFT",entityStatus:"DRAFT",
  legalName:"Example Lda",invoiceAddress:"Example Street",invoicePostalCode:"1234",createdAt:stamp};
const tax={taxRegistrationId:"tax",legalEntityId:"entity",jurisdictionCode:"PT",taxKind:"VAT",taxNumber:"PT 123456789",status:"DRAFT"};
const event={eventId:"event",legalEntityId:"entity",roleAssignmentId:"role",target:"ROLE_ASSIGNMENT",action:"CREATED",actorId:"admin",actorName:"Admin",
  createdAt:stamp,officialVerificationReference:null,sourceContractId:"doc",sourceReference:"invoice.pdf",sourceFingerprint:"a".repeat(64)};
const response={supplierExists:true,roles:[role],taxes:[tax],events:[event],rolesTruncated:false};
beforeEach(()=>{vi.resetAllMocks();mocks.query.mockResolvedValue([response]);});
describe("Persistent supplier legal identity history",()=>{
  it("returns bounded role, tax and audit metadata including source only from selected supplier",async()=>{
    expect(await readSupplierLegalEntityHistory("hotel")).toMatchObject({ok:true,supplierId:"hotel",roles:[role],taxes:[tax],events:[event],automaticAction:false});
    const [parts,...params]=mocks.query.mock.calls[0]; const sql=parts.join("?");
    expect(sql).toContain('WHERE r."supplierId"=?');
    expect(sql).toContain('CASE WHEN c."supplierId"=?');
    expect(sql).toContain('a."roleAssignmentId" IN (SELECT "roleAssignmentId" FROM shown_roles)');
    expect(params.every(p=>p==="hotel")).toBe(true);
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|DROP)\b/i);
  });
  it("returns empty supplier history when there are no relationships",async()=>{
    mocks.query.mockResolvedValue([{...response,roles:[],taxes:[],events:[]}]);
    expect(await readSupplierLegalEntityHistory("hotel")).toMatchObject({ok:true,roles:[],taxes:[],events:[]});
  });
  it("rejects missing supplier, malformed IDs and cross-entity history",async()=>{
    mocks.query.mockResolvedValueOnce([{...response,supplierExists:false}]).mockResolvedValueOnce([{...response,events:[{...event,legalEntityId:"other"}]}]);
    expect(await readSupplierLegalEntityHistory("hotel")).toMatchObject({code:"SUPPLIER_NOT_FOUND"});
    expect(await readSupplierLegalEntityHistory("hotel")).toMatchObject({code:"INVALID_HISTORY_RESPONSE"});
    expect(await readSupplierLegalEntityHistory("../bad")).toMatchObject({code:"INVALID_EVIDENCE"});
    expect(mocks.query).toHaveBeenCalledTimes(2);
  });
  it("rejects another supplier's role event and unscoped source data",async()=>{
    mocks.query.mockResolvedValueOnce([{...response,events:[{...event,roleAssignmentId:"other"}]}])
      .mockResolvedValueOnce([{...response,events:[{...event,sourceContractId:null}]}]);
    for(let i=0;i<2;i++)expect(await readSupplierLegalEntityHistory("hotel")).toMatchObject({code:"INVALID_HISTORY_RESPONSE"});
  });
  it("reports bounded results explicitly and never returns more than 100 events",async()=>{
    mocks.query.mockResolvedValue([{...response,events:Array.from({length:101},(_,i)=>({...event,eventId:"event-"+i}))}]);
    const result=await readSupplierLegalEntityHistory("hotel");
    expect(result).toMatchObject({ok:true,truncated:true});
    if(result.ok)expect(result.events).toHaveLength(100);
  });
});

it("returns independently reviewed official reference for identity and VAT only",async()=>{
  const official={...event,target:"ENTITY",roleAssignmentId:null,action:"VERIFIED",sourceContractId:null,sourceReference:null,
    sourceFingerprint:null,officialVerificationReference:"Official registry | https://registry.example.org | ref"};
  mocks.query.mockResolvedValue([{...response,events:[official]}]);
  expect(await readSupplierLegalEntityHistory("hotel")).toMatchObject({ok:true,events:[official]});
  mocks.query.mockResolvedValue([{...response,events:[{...official,target:"ROLE_ASSIGNMENT",roleAssignmentId:"role"}]}]);
  expect(await readSupplierLegalEntityHistory("hotel")).toMatchObject({ok:false,code:"INVALID_HISTORY_RESPONSE"});
});
