import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { checkOfficialEvidence, officialVerificationApprovalSchema, officialVerificationReceiptSchema } from "./supplierLegalEntityVerification";
import { officialVerificationPilotEnabled, officialVerificationTargetAllowed, officialVerificationScopeMatches, officialEvidenceCheckToken } from "./supplierLegalEntityVerificationPilot";
import { readVerificationSnapshot } from "./readSupplierLegalEntityVerification";

const fail=(code:string)=>({ok:false as const,code,writeEnabled:false as const});
class Rejected extends Error {constructor(readonly code:string){super(code);}}
function reject(code:string):never{throw new Rejected(code);}
type Returned={id:string;status:string;verifiedById:string;verificationMethod:string;verificationReference:string};

export async function approveSupplierOfficialVerification(actorId:string,request:unknown){
  if(!officialVerificationPilotEnabled())return fail("WRITE_RELEASE_LOCKED");
  const parsed=officialVerificationApprovalSchema.safeParse(request);
  if(!parsed.success||! /^[A-Za-z0-9_-]{1,100}$/.test(actorId))return fail("INVALID_APPROVAL");
  const {selector,snapshotToken,evidence,evidenceCheckToken}=parsed.data;
  if(!officialVerificationTargetAllowed(selector))return fail("PILOT_SCOPE_REQUIRED");
  if(officialEvidenceCheckToken(snapshotToken,evidence)!==evidenceCheckToken)return fail("EVIDENCE_CHANGED");
  const auditEventId=randomUUID();
  const reference=[evidence.authority,evidence.officialUrl,evidence.reference,evidence.reviewedOn].join(" | ");
  let transactionStarted=false;
  try{
    transactionStarted=true;
    return await db.$transaction(async tx=>{
      if(!officialVerificationPilotEnabled())reject("WRITE_RELEASE_LOCKED");
      // Reconfirm active administrator and exact supplier link using the transaction.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${actorId} FOR SHARE`;
      const actor=await tx.user.findUnique({where:{id:actorId},select:{role:true,status:true}});
      if(actor?.role!=="ADMIN"||actor.status!=="ACTIVE")reject("ADMIN_REQUIRED");
      await tx.$queryRaw`SELECT id FROM "SupplierLegalEntity" WHERE id=${selector.legalEntityId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "SupplierLegalEntityRoleAssignment" WHERE "supplierId"=${selector.supplierId}
        AND "legalEntityId"=${selector.legalEntityId} AND status<>'RETIRED' FOR SHARE`;
      if(selector.target==="TAX_REGISTRATION")await tx.$queryRaw`SELECT id FROM "SupplierLegalEntityTaxRegistration"
        WHERE id=${selector.targetId} AND "legalEntityId"=${selector.legalEntityId} FOR UPDATE`;
      const current=await readVerificationSnapshot(selector,tx);
      if(!current.ok)reject(current.code);
      const s=current.snapshot;
      if(current.snapshotToken!==snapshotToken)reject("CRM_CHANGED");
      if(!officialVerificationScopeMatches(s,evidence))reject("PILOT_SCOPE_REQUIRED");
      if(checkOfficialEvidence(s,evidence,new Date().toISOString().slice(0,10)).length)reject("INVALID_EVIDENCE");
      // Never silently merge an existing registration number. The serializable
      // transaction checks every identity state (including drafts/retired).
      if(selector.target==="ENTITY"){
        const duplicates=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "SupplierLegalEntity"
          WHERE id<>${selector.legalEntityId} AND "registrationCountryCode"=${evidence.jurisdictionCode}
            AND upper(regexp_replace(COALESCE("companyRegistrationNumber",''),'[[:space:].-]','','g'))=
                upper(regexp_replace(${evidence.registrationNumber},'[[:space:].-]','','g')) LIMIT 1`;
        if(duplicates.length)reject("DUPLICATE_REVIEW_REQUIRED");
      }
      const rows=selector.target==="ENTITY"?await tx.$queryRaw<Returned[]>`
        UPDATE "SupplierLegalEntity" SET "registrationCountryCode"=${evidence.jurisdictionCode},
          "companyRegistrationNumber"=${evidence.registrationNumber},status='VERIFIED',"verifiedById"=${actorId},
          "verifiedAt"=CURRENT_TIMESTAMP,"verificationMethod"='OFFICIAL_REGISTRY',"verificationReference"=${reference},"updatedAt"=CURRENT_TIMESTAMP
        WHERE id=${selector.legalEntityId} AND status='DRAFT'
        RETURNING id,status::text AS status,"verifiedById","verificationMethod"::text AS "verificationMethod","verificationReference"`
      :await tx.$queryRaw<Returned[]>`
        UPDATE "SupplierLegalEntityTaxRegistration" SET status='VERIFIED',"verifiedById"=${actorId},
          "verifiedAt"=CURRENT_TIMESTAMP,"verificationMethod"='OFFICIAL_REGISTRY',"verificationReference"=${reference},"updatedAt"=CURRENT_TIMESTAMP
        WHERE id=${selector.targetId} AND "legalEntityId"=${selector.legalEntityId} AND status='DRAFT'
        RETURNING id,status::text AS status,"verifiedById","verificationMethod"::text AS "verificationMethod","verificationReference"`;
      if(rows.length!==1||rows[0].id!==selector.targetId||rows[0].status!=="VERIFIED"||rows[0].verifiedById!==actorId||
        rows[0].verificationMethod!=="OFFICIAL_REGISTRY"||rows[0].verificationReference!==reference)reject("WRITE_VERIFICATION_FAILED");
      const previousValues=JSON.stringify(s);
      const newValues=JSON.stringify({targetId:selector.targetId,status:"VERIFIED",legalName:s.legalName,
        ...(selector.target==="ENTITY"?{registrationCountryCode:evidence.jurisdictionCode,companyRegistrationNumber:evidence.registrationNumber}:{tax:s.tax}),
        verifiedById:actorId,verificationMethod:"OFFICIAL_REGISTRY",verificationReference:reference,
        evidence,explicitlyApproved:true,systemIndependentlyVerified:false,relationshipVerified:false,paymentBeneficiaryVerified:false});
      const audit=await tx.$queryRaw<{id:string}[]>`INSERT INTO "SupplierLegalEntityAuditEvent"
        ("id","legalEntityId","taxRegistrationId","actorId","target","action","previousValues","newValues","sourceReference","verificationMethod","verificationReference")
        VALUES (${auditEventId},${selector.legalEntityId},${selector.target==="TAX_REGISTRATION"?selector.targetId:null},${actorId},
          ${selector.target}::"SupplierLegalEntityAuditTarget",'VERIFIED',${previousValues}::jsonb,${newValues}::jsonb,
          ${reference},'OFFICIAL_REGISTRY',${reference}) RETURNING id`;
      if(audit.length!==1||audit[0].id!==auditEventId)reject("WRITE_VERIFICATION_FAILED");
      return officialVerificationReceiptSchema.parse({ok:true,stage:"APPROVE_OFFICIAL",selector,auditEventId,status:"VERIFIED",
        verificationMethod:"OFFICIAL_REGISTRY",writeEnabled:false,automaticAction:false,systemIndependentlyVerified:false});
    },{isolationLevel:"Serializable",maxWait:5000,timeout:20000});
  }catch(error){
    if(error instanceof Rejected)return fail(error.code);
    const e=error as {code?:string;meta?:{code?:string}};
    if(e?.code==="P2002"||e?.meta?.code==="23505")return fail("DUPLICATE_REVIEW_REQUIRED");
    if(e?.code==="P2034"||["40001","40P01"].includes(e?.meta?.code||""))return fail("CONCURRENT_CHANGE");
    return fail(transactionStarted?"SAVE_OUTCOME_UNKNOWN":"EVIDENCE_READ_FAILED");
  }
}
