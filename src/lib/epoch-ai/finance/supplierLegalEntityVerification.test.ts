import { describe, expect, it } from "vitest";
import { checkOfficialEvidence,officialEvidenceSchema,verificationBlockers,verificationRequestSchema,verificationSnapshotSchema,
  type VerificationSnapshot,type OfficialEvidence } from "./supplierLegalEntityVerification";
const stamp="2026-12-16T18:00:00.000001Z";
const base:VerificationSnapshot={selector:{supplierId:"hotel",legalEntityId:"entity",target:"ENTITY",targetId:"entity"},
  legalName:"Example Lda",entityStatus:"DRAFT",registrationCountryCode:null,companyRegistrationNumber:null,
  entityUpdatedAt:stamp,targetStatus:"DRAFT",targetUpdatedAt:stamp,tax:null,role:null,verifiedVats:[],vatLimitReached:false};
const official:OfficialEvidence={authority:"Company register",officialUrl:"https://registry.example.org/records",reference:"record123",
  reviewedOn:"2026-12-16",legalName:"Example Lda",jurisdictionCode:"PT",registrationNumber:"123456789",independentlyReviewed:true};
const today="2026-12-16";
const tax:VerificationSnapshot={...base,selector:{...base.selector,target:"TAX_REGISTRATION",targetId:"vat"},
  tax:{jurisdictionCode:"PT",taxKind:"VAT",taxNumber:"PT 123 456 789",normalizedNumber:"123456789"}};
const role:VerificationSnapshot={...base,selector:{...base.selector,target:"ROLE_ASSIGNMENT",targetId:"role"},role:"INVOICING"};
describe("Independent verification review",()=>{
  it("accepts matching administrator-entered official fields without changing status",()=>{
    expect(checkOfficialEvidence(base,official,today)).toEqual([]);
    expect(base.entityStatus).toBe("DRAFT");
    expect(verificationSnapshotSchema.safeParse(base).success).toBe(true);
  });
  it("accepts only exact normalized name and country/registration identity",()=>{
    expect(checkOfficialEvidence({...base,registrationCountryCode:"PT",companyRegistrationNumber:"123456789"},{...official,legalName:"  example  LDA "},today)).toEqual([]);
    expect(checkOfficialEvidence({...base,registrationCountryCode:"ES",companyRegistrationNumber:"987654321"},{...official,legalName:"Example Hotel"},today)).toHaveLength(3);
  });
  it("checks the precise VAT rather than changing or verifying the company",()=>{
    expect(checkOfficialEvidence(tax,official,today)).toEqual([]);
    expect(checkOfficialEvidence(tax,{...official,registrationNumber:"PT 123 456 780"},today)).toHaveLength(1);
    expect(checkOfficialEvidence(tax,{...official,jurisdictionCode:"ES"},today)).toHaveLength(1);
    expect(checkOfficialEvidence({...tax,tax:{...tax.tax!,taxKind:"OTHER_TAX_ID"}},official,today)).not.toEqual([]);
  });
  it("requires a real historical review date and limits registration number",()=>{
    for(const reviewedOn of ["2026-02-30","2026-12-17","2026-13-01"])expect(checkOfficialEvidence(base,{...official,reviewedOn},today)).not.toEqual([]);
    expect(checkOfficialEvidence(base,{...official,registrationNumber:"a".repeat(101)},today)).not.toEqual([]);
  });
  it("rejects untrusted URL syntax, credentials, tokens, and missing attestation",()=>{
    for(const officialUrl of ["http://registry.example.org","https://a:b@registry.example.org","https://registry.example.org/?token=x","https://registry.example.org/#fragment","javascript:alert(1)"])
      expect(officialEvidenceSchema.safeParse({...official,officialUrl}).success).toBe(false);
    expect(officialEvidenceSchema.safeParse({...official,independentlyReviewed:false}).success).toBe(false);
  });
  it("requires separately verified company and VAT before commercial evidence",()=>{
    expect(verificationBlockers(role)).toHaveLength(2);
    expect(verificationBlockers({...role,entityStatus:"VERIFIED"})).toHaveLength(1);
    const ready={...role,entityStatus:"VERIFIED" as const,verifiedVats:[{id:"vat",jurisdictionCode:"PT",taxNumber:"PT123456789",normalizedNumber:"123456789",updatedAt:stamp}]};
    expect(verificationBlockers(ready)).toEqual([]);
    expect(verificationBlockers({...ready,vatLimitReached:true})).not.toEqual([]);
    expect(verificationBlockers({...ready,role:"PAYMENT_BENEFICIARY"})).not.toEqual([]);
    expect(checkOfficialEvidence(ready,official,today)).not.toEqual([]);
  });
  it("blocks retired and already verified targets",()=>{
    expect(verificationBlockers({...base,entityStatus:"RETIRED",targetStatus:"RETIRED"})).toHaveLength(2);
    expect(verificationBlockers({...base,entityStatus:"VERIFIED",targetStatus:"VERIFIED"})).toHaveLength(1);
  });
  it("rejects cross-target mismatch, extra fields, forged status, and all write actions",()=>{
    expect(verificationSnapshotSchema.safeParse({...base,role:"INVOICING"}).success).toBe(false);
    expect(verificationRequestSchema.safeParse({action:"PREPARE",selector:{...base.selector,targetId:"other"}}).success).toBe(false);
    expect(verificationRequestSchema.safeParse({action:"PREPARE",selector:base.selector,verified:true}).success).toBe(false);
    for(const action of ["VERIFY","REGISTER","SAVE","APPROVE","UPDATE"])expect(verificationRequestSchema.safeParse({action,selector:base.selector}).success).toBe(false);
  });
});
