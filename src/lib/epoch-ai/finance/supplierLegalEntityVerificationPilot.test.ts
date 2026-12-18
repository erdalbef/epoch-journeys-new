import { afterEach,describe,expect,it,vi } from "vitest";
vi.mock("server-only",()=>({}));
import { officialVerificationPilotEnabled,officialVerificationTargetAllowed,officialVerificationScopeMatches,officialEvidenceCheckToken } from "./supplierLegalEntityVerificationPilot";
import type { OfficialEvidence,VerificationSnapshot,VerificationTarget } from "./supplierLegalEntityVerification";
export const selector:VerificationTarget={supplierId:"cmtgzphzg0000c1ngzikg8q9j",legalEntityId:"85d7b630-cd59-4e23-9b9f-b2815ca74b1d",target:"ENTITY",targetId:"85d7b630-cd59-4e23-9b9f-b2815ca74b1d"};
const vatSelector:VerificationTarget={...selector,target:"TAX_REGISTRATION",targetId:"d42a533e-4491-4ab5-b3d6-40c06d0a3424"};
const name="Vasco Filipe Perfeiro - Empreendimentos Turisticos e Hoteleiro, LDA";
const evidence:OfficialEvidence={authority:"Test registry",officialUrl:"https://registry.example.org",reference:"test",reviewedOn:"2026-12-16",legalName:name,jurisdictionCode:"PT",registrationNumber:"503173991",independentlyReviewed:true};
const stamp="2026-12-16T00:00:00.000001Z";
const snapshot:VerificationSnapshot={selector,legalName:name,entityStatus:"DRAFT",registrationCountryCode:null,companyRegistrationNumber:null,
  entityUpdatedAt:stamp,targetStatus:"DRAFT",targetUpdatedAt:stamp,tax:null,role:null,verifiedVats:[],vatLimitReached:false};
function env(){
  vi.stubEnv("NODE_ENV","development");
  vi.stubEnv("DATABASE_URL","postgresql://offline:offline@ep-lively-glade-aiw7trwk-pooler.c-4.us-east-1.aws.neon.tech/neondb?sslmode=require");
  vi.stubEnv("DIRECT_URL","postgresql://offline:offline@ep-lively-glade-aiw7trwk.c-4.us-east-1.aws.neon.tech/neondb?sslmode=require");
  vi.stubEnv("EPOCH_SUPPLIER_OFFICIAL_VERIFICATION_PILOT","APPROVED-1P-HOTEL-REGINA");
  vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_RELEASE","");
  vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_PILOT","");
}
afterEach(()=>vi.unstubAllEnvs());
describe("Official verification pilot authorization",()=>{
  it("is false by default, except exact local flag and approved Neon database",()=>{
    env();expect(officialVerificationPilotEnabled()).toBe(true);
    vi.stubEnv("EPOCH_SUPPLIER_OFFICIAL_VERIFICATION_PILOT","");expect(officialVerificationPilotEnabled()).toBe(false);
    env();vi.stubEnv("NODE_ENV","production");expect(officialVerificationPilotEnabled()).toBe(false);
  });
  it("rejects wrong host or conflicting general draft release",()=>{
    env();vi.stubEnv("DIRECT_URL","postgresql://offline:offline@evil.invalid/neondb?sslmode=require");expect(officialVerificationPilotEnabled()).toBe(false);
    env();vi.stubEnv("EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_RELEASE","APPROVED-1N");expect(officialVerificationPilotEnabled()).toBe(false);
  });
  it("restricts exact approved IDs and excludes all roles",()=>{
    expect(officialVerificationTargetAllowed(selector)).toBe(true);expect(officialVerificationTargetAllowed(vatSelector)).toBe(true);
    expect(officialVerificationTargetAllowed({...selector,supplierId:"other"})).toBe(false);
    expect(officialVerificationTargetAllowed({...selector,target:"ROLE_ASSIGNMENT"})).toBe(false);
    expect(officialVerificationTargetAllowed({...vatSelector,targetId:"other"})).toBe(false);
  });
  it("requires exact name and PT VAT identity",()=>{
    expect(officialVerificationScopeMatches(snapshot,evidence)).toBe(true);
    expect(officialVerificationScopeMatches({...snapshot,legalName:"Other Name"},evidence)).toBe(false);
    expect(officialVerificationScopeMatches(snapshot,{...evidence,jurisdictionCode:"ES"})).toBe(false);
    const vat:VerificationSnapshot={...snapshot,selector:vatSelector,tax:{jurisdictionCode:"PT",taxKind:"VAT",taxNumber:"PT503173991",normalizedNumber:"503173991"}};
    expect(officialVerificationScopeMatches(vat,evidence)).toBe(true);
    expect(officialVerificationScopeMatches({...vat,tax:{...vat.tax!,normalizedNumber:"000000000"}},evidence)).toBe(false);
  });
  it("binds evidence and previous snapshot without serving as authorization",()=>{
    expect(officialEvidenceCheckToken("a",evidence)).toMatch(/^[a-f0-9]{64}$/);
    expect(officialEvidenceCheckToken("a",evidence)).not.toBe(officialEvidenceCheckToken("a",{...evidence,reference:"changed"}));
    expect(officialEvidenceCheckToken("a",evidence)).not.toBe(officialEvidenceCheckToken("b",evidence));
  });
});
