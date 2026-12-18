import { z } from "zod";
import { legalEntityDraftInputSchema, normalizeDraftVat, prepareLegalEntityDraftResponseSchema } from "./supplierLegalEntityDraft";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const status = z.enum(["DRAFT","VERIFIED","RETIRED"]);
const country = z.string().regex(/^[A-Z]{2}$/);
const timestamp = z.string().datetime();
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const line = (max: number) => z.string().trim().min(1).max(max).refine(v=>!/[\u0000-\u001f\u007f]/.test(v));
export const verificationTargetSchema = z.object({
  supplierId:id, legalEntityId:id, target:z.enum(["ENTITY","TAX_REGISTRATION","ROLE_ASSIGNMENT"]), targetId:id,
}).strict().refine(v=>v.target!=="ENTITY" || v.targetId===v.legalEntityId);
const vat = z.object({ id, jurisdictionCode:country, taxNumber:line(120), normalizedNumber:line(120), updatedAt:timestamp }).strict();
export const verificationSnapshotSchema = z.object({
  selector:verificationTargetSchema, legalName:line(250), entityStatus:status,
  registrationCountryCode:country.nullable(), companyRegistrationNumber:line(100).nullable(),
  entityUpdatedAt:timestamp, targetStatus:status, targetUpdatedAt:timestamp,
  tax:z.object({ jurisdictionCode:country,taxKind:z.enum(["VAT","OTHER_TAX_ID"]),taxNumber:line(120),normalizedNumber:line(120) }).strict().nullable(),
  role:z.enum(["CONTRACTING","INVOICING","PAYMENT_BENEFICIARY"]).nullable(),
  verifiedVats:z.array(vat).max(20), vatLimitReached:z.boolean(),
}).strict().refine(v=> (v.selector.target==="TAX_REGISTRATION")===(v.tax!==null) &&
  (v.selector.target==="ROLE_ASSIGNMENT")===(v.role!==null) &&
  (v.selector.target!=="ENTITY" || v.entityStatus===v.targetStatus && v.entityUpdatedAt===v.targetUpdatedAt) &&
  v.verifiedVats.every(t=>normalizeDraftVat(t.taxNumber,t.jurisdictionCode)===t.normalizedNumber) &&
  new Set(v.verifiedVats.map(t=>t.id)).size===v.verifiedVats.length);
export type VerificationTarget = z.infer<typeof verificationTargetSchema>;
export type VerificationSnapshot = z.infer<typeof verificationSnapshotSchema>;

export function verificationBlockers(s: VerificationSnapshot): string[] {
  const blockers: string[]=[];
  if(s.entityStatus==="RETIRED") blockers.push("Retired legal entity.");
  if(s.targetStatus!=="DRAFT") blockers.push("Only a draft record is eligible for verification review.");
  if(s.tax && s.tax.taxKind!=="VAT") blockers.push("Non-VAT tax registration verification is not released.");
  if(s.role==="PAYMENT_BENEFICIARY") blockers.push("Independent payment-beneficiary verification is locked.");
  if(s.role && s.role!=="PAYMENT_BENEFICIARY"){
    if(s.entityStatus!=="VERIFIED") blockers.push("Verify the legal company identity first.");
    if(!s.verifiedVats.length) blockers.push("Verify the VAT registration first.");
    if(s.vatLimitReached) blockers.push("VAT record limit reached; separate review required.");
  }
  return blockers;
}
export const officialEvidenceSchema = z.object({
  authority:line(100), officialUrl:line(220).refine(v=>{
    try{const u=new URL(v);return u.protocol==="https:"&&u.hostname.includes(".")&&!u.username&&!u.password&&!u.search&&!u.hash&&!u.port;}
    catch{return false;}
  }),
  reference:line(100), reviewedOn:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  legalName:line(250), jurisdictionCode:country, registrationNumber:line(120),
  independentlyReviewed:z.literal(true),
}).strict();
export type OfficialEvidence = z.infer<typeof officialEvidenceSchema>;
const comparable = (v:string)=>v.normalize("NFC").trim().replace(/\s+/g," ").toLowerCase();
export const namesMatch = (a:string,b:string)=>comparable(a)===comparable(b);

export function checkOfficialEvidence(s:VerificationSnapshot,e:OfficialEvidence,today:string): string[]{
  const errors=verificationBlockers(s);
  if(s.selector.target==="ROLE_ASSIGNMENT") return [...errors,"A commercial relationship requires separate document evidence."];
  const d=new Date(e.reviewedOn+"T00:00:00Z");
  if(!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10)!==e.reviewedOn || e.reviewedOn>today) errors.push("Enter a valid review date, not in the future.");
  if(!namesMatch(e.legalName,s.legalName)) errors.push("Official legal name does not match the selected CRM record.");
  if(s.tax){
    if(e.jurisdictionCode!==s.tax.jurisdictionCode || normalizeDraftVat(e.registrationNumber,e.jurisdictionCode)!==s.tax.normalizedNumber ||
      normalizeDraftVat(s.tax.taxNumber,s.tax.jurisdictionCode)!==s.tax.normalizedNumber) errors.push("Official VAT identity does not match the selected tax registration.");
  }else{
    if(e.registrationNumber.length>100 || !/[0-9]/.test(e.registrationNumber) || /[^A-Za-z0-9 .-]/.test(e.registrationNumber)) errors.push("Enter a valid-format company registration identifier from the official record.");
    if(s.registrationCountryCode && s.registrationCountryCode!==e.jurisdictionCode) errors.push("Registered country conflicts with CRM.");
    if(s.companyRegistrationNumber && !namesMatch(s.companyRegistrationNumber,e.registrationNumber)) errors.push("Company registration number conflicts with CRM.");
  }
  if([e.authority,e.officialUrl,e.reference,e.reviewedOn].join(" | ").length>500) errors.push("Evidence reference exceeds the audit limit.");
  return errors;
}
export const officialVerificationApprovalSchema=z.object({action:z.literal("APPROVE_OFFICIAL"),selector:verificationTargetSchema,snapshotToken:digest,
  evidence:officialEvidenceSchema,evidenceCheckToken:digest,approved:z.literal(true)}).strict().refine(x=>x.selector.target!=="ROLE_ASSIGNMENT");
export type OfficialVerificationApproval=z.infer<typeof officialVerificationApprovalSchema>;
export const verificationRequestSchema=z.discriminatedUnion("action",[
  z.object({action:z.literal("PREPARE"),selector:verificationTargetSchema}).strict(),
  z.object({action:z.literal("CHECK_OFFICIAL"),selector:verificationTargetSchema,snapshotToken:digest,evidence:officialEvidenceSchema}).strict(),
  z.object({action:z.literal("PREPARE_DOCUMENT"),selector:verificationTargetSchema,snapshotToken:digest,contractId:id}).strict(),
  z.object({action:z.literal("CHECK_DOCUMENT"),selector:verificationTargetSchema,snapshotToken:digest,input:legalEntityDraftInputSchema,
    relationshipReviewed:z.literal(true),taxRegistrationId:id}).strict(),
]);
export type VerificationRequest=z.infer<typeof verificationRequestSchema>;
const common={ok:z.literal(true),snapshot:verificationSnapshotSchema,snapshotToken:digest,blockers:z.array(z.string().max(250)).max(20),
  writeEnabled:z.literal(false),verificationPerformed:z.literal(false),automaticAction:z.literal(false)};
export const verificationResponseSchema=z.discriminatedUnion("stage",[
  z.object({...common,stage:z.literal("PREPARE")}).strict(),
  z.object({...common,stage:z.literal("CHECK_OFFICIAL"),evidenceMatches:z.boolean(),approvalAvailable:z.boolean(),evidenceCheckToken:digest.nullable()}).strict(),
  z.object({...common,stage:z.literal("PREPARE_DOCUMENT"),document:prepareLegalEntityDraftResponseSchema}).strict(),
  z.object({...common,stage:z.literal("CHECK_DOCUMENT"),evidenceMatches:z.boolean()}).strict(),
]).refine(r=>!("evidenceMatches" in r)||r.evidenceMatches===(r.blockers.length===0))
  .refine(r=>r.stage!=="CHECK_OFFICIAL"||(!r.approvalAvailable||r.evidenceMatches)&&
    (r.evidenceCheckToken!==null)===r.approvalAvailable);
export type VerificationResponse=z.infer<typeof verificationResponseSchema>;

export const officialVerificationReceiptSchema=z.object({
  ok:z.literal(true),stage:z.literal("APPROVE_OFFICIAL"),selector:verificationTargetSchema,
  auditEventId:id,status:z.literal("VERIFIED"),verificationMethod:z.literal("OFFICIAL_REGISTRY"),
  writeEnabled:z.literal(false),automaticAction:z.literal(false),systemIndependentlyVerified:z.literal(false),
}).strict().refine(r=>r.selector.target!=="ROLE_ASSIGNMENT");
export type OfficialVerificationReceipt=z.infer<typeof officialVerificationReceiptSchema>;
