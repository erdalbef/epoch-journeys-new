import { beforeEach, describe, expect, it, vi } from "vitest";
import { type VerificationTarget, type VerificationRequest } from "./supplierLegalEntityVerification";
const mocks=vi.hoisted(()=>({query:vi.fn(),evidence:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/db",()=>({db:{$queryRaw:mocks.query}}));
vi.mock("./supplierLegalEntityDraftService",()=>({prepareEvidence:mocks.evidence}));
import { readVerificationSnapshot,reviewSupplierLegalEntityVerification } from "./readSupplierLegalEntityVerification";
const stamp="2026-12-16T00:00:00.000001Z";
const selector:VerificationTarget={supplierId:"hotel",legalEntityId:"entity",target:"ENTITY",targetId:"entity"};
const snapshot={legalName:"Example Lda",entityStatus:"DRAFT",registrationCountryCode:null,companyRegistrationNumber:null,
  entityUpdatedAt:stamp,targetStatus:"DRAFT",targetUpdatedAt:stamp,tax:null,role:null,verifiedVats:[],vatLimitReached:false};
const role={...selector,target:"ROLE_ASSIGNMENT" as const,targetId:"role"};
const ready={...snapshot,entityStatus:"VERIFIED",role:"INVOICING",verifiedVats:[{id:"vat",jurisdictionCode:"PT",taxNumber:"PT123456789",normalizedNumber:"123456789",updatedAt:stamp}]};
const source={supplierId:"hotel",contractId:"doc",supplierUpdatedAt:stamp,sourceUpdatedAt:stamp,sourceVersion:1,sourceFingerprint:"a".repeat(64),sourceReference:"invoice.pdf"};
const evidence={ok:true,source,review:{suggestedRole:"INVOICING",candidates:[
  {field:"legalName",value:"Example Lda",candidateIndex:0,sourceLine:2,attribution:"UNASSIGNED"},
  {field:"taxNumber",value:"PT123456789",candidateIndex:1,sourceLine:3,attribution:"UNASSIGNED"}]},extractionLimited:false,verificationDocumentKind:"INVOICE"};
const set=(value:object)=>mocks.query.mockResolvedValue([{snapshot:value}]);
async function token(s:VerificationTarget=selector){const r=await readVerificationSnapshot(s);if(!r.ok)throw Error(r.code);return r.snapshotToken;}
beforeEach(()=>{vi.resetAllMocks();set(snapshot);mocks.evidence.mockResolvedValue(evidence);});
describe("Scoped read-only independent verification service",()=>{
  it("uses only a parameterized SELECT, and requires a supplier role and exact target",async()=>{
    expect(await reviewSupplierLegalEntityVerification({action:"PREPARE",selector})).toMatchObject({ok:true,stage:"PREPARE",writeEnabled:false,verificationPerformed:false,blockers:[]});
    const [parts,...params]=mocks.query.mock.calls[0];const sql=parts.join("?");
    expect(sql).toContain('a."supplierId"=?');expect(sql).toContain('t."legalEntityId"=e.id');expect(sql).toContain('r."supplierId"=?');
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER|DROP)\b/i);expect(params).toContain("hotel");
    expect(mocks.evidence).not.toHaveBeenCalled();
  });
  it("fails closed for missing or invalid records",async()=>{
    mocks.query.mockResolvedValueOnce([]);expect(await readVerificationSnapshot(selector)).toMatchObject({code:"TARGET_NOT_FOUND"});
    set({...snapshot,role:"INVOICING"});expect(await readVerificationSnapshot(selector)).toMatchObject({code:"INVALID_SNAPSHOT"});
  });
  it("rechecks snapshot for official evidence and returns only a comparison",async()=>{
    const req={action:"CHECK_OFFICIAL" as const,selector,snapshotToken:await token(),evidence:{authority:"Registry",officialUrl:"https://registry.example.org",reference:"ref",reviewedOn:"2020-01-01",legalName:"Example Lda",jurisdictionCode:"PT",registrationNumber:"123456789",independentlyReviewed:true as const}};
    expect(await reviewSupplierLegalEntityVerification(req)).toMatchObject({ok:true,evidenceMatches:true,verificationPerformed:false,writeEnabled:false});
    set({...snapshot,entityUpdatedAt:"2026-12-16T00:00:00.000002Z",targetUpdatedAt:"2026-12-16T00:00:00.000002Z"});
    expect(await reviewSupplierLegalEntityVerification(req)).toMatchObject({code:"CRM_CHANGED"});
    expect(mocks.evidence).not.toHaveBeenCalled();
  });
  it("stops draft role and payment beneficiary before reading storage",async()=>{
    for(const value of [{...snapshot,role:"INVOICING"},{...ready,role:"PAYMENT_BENEFICIARY"}]){
      set(value);expect(await reviewSupplierLegalEntityVerification({action:"PREPARE_DOCUMENT",selector:role,snapshotToken:await token(role),contractId:"doc"})).toMatchObject({code:"PREREQUISITES_REQUIRED"});
    }
    expect(mocks.evidence).not.toHaveBeenCalled();
  });
  it("loads only a scoped saved document; proforma evidence remains blocked",async()=>{
    set(ready);const req={action:"PREPARE_DOCUMENT" as const,selector:role,snapshotToken:await token(role),contractId:"doc"};
    expect(await reviewSupplierLegalEntityVerification(req)).toMatchObject({ok:true,stage:"PREPARE_DOCUMENT",document:{source,writeEnabled:false},blockers:[]});
    expect(mocks.evidence).toHaveBeenCalledWith("hotel","doc");
    mocks.evidence.mockResolvedValueOnce({...evidence,verificationDocumentKind:"PROFORMA_INVOICE"});
    const r=await reviewSupplierLegalEntityVerification(req);expect(r).toMatchObject({ok:true,blockers:[expect.stringContaining("final invoice")]});
  });
  it("compares chosen candidate and exact verified VAT, and rejects source changes",async()=>{
    set(ready);const req:Extract<VerificationRequest,{action:"CHECK_DOCUMENT"}>={action:"CHECK_DOCUMENT",selector:role,snapshotToken:await token(role),relationshipReviewed:true,taxRegistrationId:"vat",
      input:{source,role:"INVOICING",jurisdictionCode:"PT",legalName:{candidateIndex:0,expectedValue:"Example Lda"},vat:{candidateIndex:1,expectedValue:"PT123456789"},
        invoiceAddress:null,invoicePostalCode:null,originalDocumentReviewed:true,sameEntityEvidenceReviewed:true}};
    expect(await reviewSupplierLegalEntityVerification(req)).toMatchObject({ok:true,evidenceMatches:true,verificationPerformed:false});
    expect(await reviewSupplierLegalEntityVerification({...req,taxRegistrationId:"other"})).toMatchObject({ok:true,evidenceMatches:false});
    expect(await reviewSupplierLegalEntityVerification({...req,input:{...req.input,source:{...source,supplierId:"other"}}})).toMatchObject({code:"SOURCE_CHANGED"});
    mocks.evidence.mockResolvedValueOnce({...evidence,source:{...source,sourceVersion:2}});
    expect(await reviewSupplierLegalEntityVerification(req)).toMatchObject({code:"SOURCE_CHANGED"});
  });
  it("disallows stale CRM state after original evidence is read",async()=>{
    set(ready);const snapshotToken=await token(role);
    mocks.query.mockResolvedValueOnce([{snapshot:ready}]).mockResolvedValueOnce([{snapshot:{...ready,targetStatus:"VERIFIED"}}]);
    expect(await reviewSupplierLegalEntityVerification({action:"PREPARE_DOCUMENT",selector:role,snapshotToken,contractId:"doc"})).toMatchObject({code:"CRM_CHANGED"});
  });
});

it("offers only an evidence-bound approval in the authorized exact official pilot",async()=>{
  const scoped:VerificationTarget={supplierId:"cmtgzphzg0000c1ngzikg8q9j",
    legalEntityId:"85d7b630-cd59-4e23-9b9f-b2815ca74b1d",target:"ENTITY",targetId:"85d7b630-cd59-4e23-9b9f-b2815ca74b1d"};
  const legalName="Vasco Filipe Perfeiro - Empreendimentos Turisticos e Hoteleiro, LDA";
  set({...snapshot,legalName});
  const req={action:"CHECK_OFFICIAL" as const,selector:scoped,snapshotToken:await token(scoped),evidence:{
    authority:"Mock official register",officialUrl:"https://registry.example.org",reference:"ref",reviewedOn:"2020-01-01",
    legalName,jurisdictionCode:"PT",registrationNumber:"503173991",independentlyReviewed:true as const}};
  try{
    vi.stubEnv("NODE_ENV","development");
    vi.stubEnv("DATABASE_URL","postgresql://offline:offline@ep-lively-glade-aiw7trwk-pooler.c-4.us-east-1.aws.neon.tech/neondb?sslmode=require");
    vi.stubEnv("DIRECT_URL","postgresql://offline:offline@ep-lively-glade-aiw7trwk.c-4.us-east-1.aws.neon.tech/neondb?sslmode=require");
    vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_PILOT","");
    vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_RELEASE","");
    vi.stubEnv("EPOCH_SUPPLIER_OFFICIAL_VERIFICATION_PILOT","");
    expect(await reviewSupplierLegalEntityVerification(req)).toMatchObject({approvalAvailable:false,evidenceCheckToken:null,writeEnabled:false});
    vi.stubEnv("EPOCH_SUPPLIER_OFFICIAL_VERIFICATION_PILOT","APPROVED-1P-HOTEL-REGINA");
    expect(await reviewSupplierLegalEntityVerification(req)).toMatchObject({approvalAvailable:true,evidenceCheckToken:expect.stringMatching(/^[a-f0-9]{64}$/),writeEnabled:false,verificationPerformed:false});
    expect(mocks.query.mock.calls.every(([parts])=>/^\s*SELECT/.test(parts.join("?")))).toBe(true);
    expect(mocks.evidence).not.toHaveBeenCalled();
  }finally{vi.unstubAllEnvs();}
});
