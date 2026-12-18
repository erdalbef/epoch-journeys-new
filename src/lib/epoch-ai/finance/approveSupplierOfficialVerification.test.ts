import { beforeEach,describe,expect,it,vi } from "vitest";
import type { OfficialVerificationApproval, VerificationSnapshot, VerificationTarget } from "./supplierLegalEntityVerification";
const mocks=vi.hoisted(()=>({transaction:vi.fn(),query:vi.fn(),user:vi.fn(),snapshot:vi.fn(),gate:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/db",()=>({db:{$transaction:mocks.transaction}}));
vi.mock("./readSupplierLegalEntityVerification",()=>({readVerificationSnapshot:mocks.snapshot}));
vi.mock("./supplierLegalEntityVerificationPilot",async original=>{
  const actual=await original<typeof import("./supplierLegalEntityVerificationPilot")>();
  return {...actual,officialVerificationPilotEnabled:mocks.gate};
});
import { approveSupplierOfficialVerification } from "./approveSupplierOfficialVerification";
import { officialEvidenceCheckToken } from "./supplierLegalEntityVerificationPilot";
const selector:VerificationTarget={supplierId:"cmtgzphzg0000c1ngzikg8q9j",legalEntityId:"85d7b630-cd59-4e23-9b9f-b2815ca74b1d",target:"ENTITY",targetId:"85d7b630-cd59-4e23-9b9f-b2815ca74b1d"};
const vatSelector:VerificationTarget={...selector,target:"TAX_REGISTRATION",targetId:"d42a533e-4491-4ab5-b3d6-40c06d0a3424"};
const name="Vasco Filipe Perfeiro - Empreendimentos Turisticos e Hoteleiro, LDA";
const stamp="2026-12-16T00:00:00.000001Z",token="a".repeat(64);
const base:VerificationSnapshot={selector,legalName:name,entityStatus:"DRAFT",registrationCountryCode:null,companyRegistrationNumber:null,
  entityUpdatedAt:stamp,targetStatus:"DRAFT",targetUpdatedAt:stamp,tax:null,role:null,verifiedVats:[],vatLimitReached:false};
const evidence={authority:"Mock registry",officialUrl:"https://registry.example.org",reference:"test",reviewedOn:"2020-01-01",legalName:name,jurisdictionCode:"PT",registrationNumber:"503173991",independentlyReviewed:true as const};
const request:OfficialVerificationApproval={action:"APPROVE_OFFICIAL",selector,snapshotToken:token,evidence,evidenceCheckToken:officialEvidenceCheckToken(token,evidence),approved:true};
const reference=[evidence.authority,evidence.officialUrl,evidence.reference,evidence.reviewedOn].join(" | ");
const tx={$queryRaw:mocks.query,user:{findUnique:mocks.user}};
const statements=()=>mocks.query.mock.calls.map(([parts])=>parts.join("?"));
const writes=()=>statements().filter(s=>/^\s*(UPDATE|INSERT)/.test(s));
function installMock(s:VerificationSnapshot=base){
  mocks.snapshot.mockResolvedValue({ok:true,snapshot:s,snapshotToken:token});
  mocks.query.mockImplementation((parts:TemplateStringsArray,...params:unknown[])=>{
    const q=parts.join("?");
    if(/^\s*UPDATE/.test(q))return [{id:s.selector.targetId,status:"VERIFIED",verifiedById:"admin",verificationMethod:"OFFICIAL_REGISTRY",verificationReference:reference}];
    if(/^\s*INSERT/.test(q))return [{id:params[0]}];
    return [];
  });
}
beforeEach(()=>{vi.resetAllMocks();mocks.gate.mockReturnValue(true);mocks.user.mockResolvedValue({role:"ADMIN",status:"ACTIVE"});
  mocks.transaction.mockImplementation(async fn=>fn(tx));installMock();});
describe("Official verification transaction",()=>{
  it("does not connect if the pilot is disabled",async()=>{
    mocks.gate.mockReturnValue(false);expect(await approveSupplierOfficialVerification("admin",request)).toMatchObject({code:"WRITE_RELEASE_LOCKED"});
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("rejects missing approval, forged token, wrong scope and role before transaction",async()=>{
    expect(await approveSupplierOfficialVerification("admin",{...request,approved:false})).toMatchObject({code:"INVALID_APPROVAL"});
    expect(await approveSupplierOfficialVerification("admin",{...request,evidenceCheckToken:"b".repeat(64)})).toMatchObject({code:"EVIDENCE_CHANGED"});
    expect(await approveSupplierOfficialVerification("admin",{...request,selector:{...selector,supplierId:"other"}})).toMatchObject({code:"PILOT_SCOPE_REQUIRED"});
    expect(await approveSupplierOfficialVerification("admin",{...request,selector:{...selector,target:"ROLE_ASSIGNMENT"}})).toMatchObject({code:"INVALID_APPROVAL"});
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
  it("requires active administrator under lock",async()=>{
    mocks.user.mockResolvedValue({role:"AGENT",status:"ACTIVE"});
    expect(await approveSupplierOfficialVerification("admin",request)).toMatchObject({code:"ADMIN_REQUIRED"});
    expect(writes()).toHaveLength(0);
  });
  it("rechecks snapshot, rejects stale and already verified status",async()=>{
    mocks.snapshot.mockResolvedValueOnce({ok:true,snapshot:base,snapshotToken:"b".repeat(64)});
    expect(await approveSupplierOfficialVerification("admin",request)).toMatchObject({code:"CRM_CHANGED"});
    installMock({...base,entityStatus:"VERIFIED",targetStatus:"VERIFIED"});
    expect(await approveSupplierOfficialVerification("admin",request)).toMatchObject({code:"INVALID_EVIDENCE"});
    expect(writes()).toHaveLength(0);
  });
  it("rejects mismatched official evidence despite valid token",async()=>{
    const bad={...evidence,legalName:"Other Corp"};
    expect(await approveSupplierOfficialVerification("admin",{...request,evidence:bad,evidenceCheckToken:officialEvidenceCheckToken(token,bad)})).toMatchObject({code:"INVALID_EVIDENCE"});
    expect(writes()).toHaveLength(0);
  });
  it("blocks a duplicate company registration number",async()=>{
    mocks.query.mockImplementation(parts=>parts.join("?").includes("regexp_replace")?[{id:"other"}]:[]);
    expect(await approveSupplierOfficialVerification("admin",request)).toMatchObject({code:"DUPLICATE_REVIEW_REQUIRED"});
    expect(writes()).toHaveLength(0);
  });
  it("updates only entity with matching immutable event in one serializable transaction",async()=>{
    const r=await approveSupplierOfficialVerification("admin",request);
    expect(r).toMatchObject({ok:true,stage:"APPROVE_OFFICIAL",status:"VERIFIED",systemIndependentlyVerified:false});
    expect(writes()).toHaveLength(2);
    expect(writes()[0]).toContain('UPDATE "SupplierLegalEntity"');
    expect(writes()[1]).toContain('INSERT INTO "SupplierLegalEntityAuditEvent"');
    const params=mocks.query.mock.calls.find(([p])=>p.join("?").includes('INSERT INTO'))!.slice(1);
    const after=JSON.parse(params[6]);expect(after).toMatchObject({explicitlyApproved:true,systemIndependentlyVerified:false,relationshipVerified:false,paymentBeneficiaryVerified:false});
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function),{isolationLevel:"Serializable",maxWait:5000,timeout:20000});
  });
  it("approves only exact VAT without altering entity or roles",async()=>{
    const s:VerificationSnapshot={...base,selector:vatSelector,tax:{jurisdictionCode:"PT",taxKind:"VAT",taxNumber:"PT503173991",normalizedNumber:"503173991"}};
    installMock(s);
    expect(await approveSupplierOfficialVerification("admin",{...request,selector:vatSelector})).toMatchObject({ok:true,status:"VERIFIED"});
    expect(writes()).toHaveLength(2);expect(writes()[0]).toContain('UPDATE "SupplierLegalEntityTaxRegistration"');
    expect(statements().some(s=>s.includes("regexp_replace"))).toBe(false);
  });
  it("aborts transaction on failed event readback (no successful receipt)",async()=>{
    const orig=mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation((parts,...params)=>parts.join("?").includes("INSERT INTO")?[]:orig(parts,...params));
    expect(await approveSupplierOfficialVerification("admin",request)).toMatchObject({code:"WRITE_VERIFICATION_FAILED"});
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });
  it("returns ambiguous outcome and does not retry transaction",async()=>{
    mocks.transaction.mockRejectedValue(new Error("disconnected"));
    expect(await approveSupplierOfficialVerification("admin",request)).toMatchObject({code:"SAVE_OUTCOME_UNKNOWN"});
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });
});
