import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { officialVerificationPilotEnabled,officialVerificationScopeMatches,officialEvidenceCheckToken } from "./supplierLegalEntityVerificationPilot";
import { db } from "@/lib/db";
import { prepareEvidence } from "./supplierLegalEntityDraftService";
import { deriveLegalEntityDraft, prepareLegalEntityDraftResponseSchema } from "./supplierLegalEntityDraft";
import { checkOfficialEvidence, namesMatch, verificationBlockers, verificationSnapshotSchema, verificationResponseSchema,
  type VerificationTarget, type VerificationRequest } from "./supplierLegalEntityVerification";

const fail=(code:string)=>({ok:false as const,code,writeEnabled:false as const});
export async function readVerificationSnapshot(selector:VerificationTarget,client:Pick<Prisma.TransactionClient,"$queryRaw">=db){
  // One scoped SELECT; exact target binding, not a search across unrelated suppliers.
  const rows=await client.$queryRaw<{snapshot:unknown}[]>`
    SELECT jsonb_build_object(
      'legalName',e."legalName",'entityStatus',e.status::text,
      'registrationCountryCode',e."registrationCountryCode",'companyRegistrationNumber',e."companyRegistrationNumber",
      'entityUpdatedAt',to_char(e."updatedAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'targetStatus',CASE WHEN ${selector.target}='ENTITY' THEN e.status::text WHEN ${selector.target}='TAX_REGISTRATION' THEN t.status::text ELSE r.status::text END,
      'targetUpdatedAt',to_char((CASE WHEN ${selector.target}='ENTITY' THEN e."updatedAt" WHEN ${selector.target}='TAX_REGISTRATION' THEN t."updatedAt" ELSE r."updatedAt" END) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'tax',CASE WHEN t.id IS NULL THEN NULL ELSE jsonb_build_object('jurisdictionCode',t."jurisdictionCode",'taxKind',t."taxKind"::text,'taxNumber',t."taxNumber",'normalizedNumber',t."normalizedNumber") END,
      'role',r.role::text,
      'verifiedVats',COALESCE((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM (
        SELECT id,"jurisdictionCode","taxNumber","normalizedNumber",to_char("updatedAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "updatedAt"
        FROM "SupplierLegalEntityTaxRegistration" WHERE "legalEntityId"=e.id AND status='VERIFIED' AND "taxKind"='VAT' ORDER BY id LIMIT 20
      ) v),'[]'::jsonb),
      'vatLimitReached',EXISTS(SELECT 1 FROM "SupplierLegalEntityTaxRegistration" WHERE "legalEntityId"=e.id AND status='VERIFIED' AND "taxKind"='VAT' OFFSET 20)
    ) AS snapshot
    FROM "SupplierLegalEntity" e
    LEFT JOIN "SupplierLegalEntityTaxRegistration" t ON ${selector.target}='TAX_REGISTRATION' AND t.id=${selector.targetId} AND t."legalEntityId"=e.id
    LEFT JOIN "SupplierLegalEntityRoleAssignment" r ON ${selector.target}='ROLE_ASSIGNMENT' AND r.id=${selector.targetId} AND r."legalEntityId"=e.id AND r."supplierId"=${selector.supplierId}
    WHERE e.id=${selector.legalEntityId}
      AND EXISTS(SELECT 1 FROM "SupplierLegalEntityRoleAssignment" a WHERE a."legalEntityId"=e.id AND a."supplierId"=${selector.supplierId} AND a.status<>'RETIRED')
      AND ((${selector.target}='ENTITY' AND e.id=${selector.targetId}) OR (${selector.target}='TAX_REGISTRATION' AND t.id IS NOT NULL) OR (${selector.target}='ROLE_ASSIGNMENT' AND r.id IS NOT NULL))
    LIMIT 2
  `;
  if(rows.length!==1 || !rows[0].snapshot || typeof rows[0].snapshot!=="object") return fail("TARGET_NOT_FOUND");
  const parsed=verificationSnapshotSchema.safeParse({...rows[0].snapshot,selector});
  if(!parsed.success)return fail("INVALID_SNAPSHOT");
  // Schema canonicalizes property order. Token is only a stale-review detector, never authorization.
  const snapshot=parsed.data;
  const snapshotToken=createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
  return {ok:true as const,snapshot,snapshotToken};
}
export async function reviewSupplierLegalEntityVerification(request:VerificationRequest){
  const current=await readVerificationSnapshot(request.selector);
  if(!current.ok)return current;
  const {snapshot,snapshotToken}=current;
  const blockers=verificationBlockers(snapshot);
  const common={ok:true as const,snapshot,snapshotToken,writeEnabled:false as const,verificationPerformed:false as const,automaticAction:false as const};
  const result=(stage:object)=>{
    const parsed=verificationResponseSchema.safeParse({...common,...stage});
    return parsed.success?parsed.data:fail("INVALID_RESPONSE");
  };
  if(request.action==="PREPARE")return result({stage:"PREPARE",blockers});
  if(snapshotToken!==request.snapshotToken)return fail("CRM_CHANGED");
  if(request.action==="CHECK_OFFICIAL"){
    const errors=checkOfficialEvidence(snapshot,request.evidence,new Date().toISOString().slice(0,10));
    const approvalAvailable=!errors.length&&officialVerificationPilotEnabled()&&officialVerificationScopeMatches(snapshot,request.evidence);
    return result({stage:request.action,blockers:errors,evidenceMatches:!errors.length,approvalAvailable,
      evidenceCheckToken:approvalAvailable?officialEvidenceCheckToken(snapshotToken,request.evidence):null});
  }
  if(blockers.length||!snapshot.role||snapshot.role==="PAYMENT_BENEFICIARY")return fail("PREREQUISITES_REQUIRED");
  const contractId=request.action==="PREPARE_DOCUMENT"?request.contractId:request.input.source.contractId;
  if(request.action==="CHECK_DOCUMENT"&&request.input.source.supplierId!==request.selector.supplierId)return fail("SOURCE_CHANGED");
  const evidence=await prepareEvidence(request.selector.supplierId,contractId);
  if(!evidence.ok)return evidence;
  const after=await readVerificationSnapshot(request.selector);
  if(!after.ok||after.snapshotToken!==snapshotToken)return fail("CRM_CHANGED");
  const expectedKind=snapshot.role==="INVOICING"?"INVOICE":"CONTRACT";
  if(request.action==="PREPARE_DOCUMENT"){
    const document=prepareLegalEntityDraftResponseSchema.safeParse({ok:true,source:evidence.source,
      suggestedRole:evidence.review.suggestedRole,candidates:evidence.review.candidates,
      extractionLimited:evidence.extractionLimited,writeEnabled:false,verified:false,automaticAction:false});
    if(!document.success)return fail("INVALID_EVIDENCE");
    const errors=[...(evidence.extractionLimited?["Document extraction is incomplete."]:[]),
      ...(evidence.review.suggestedRole!==snapshot.role||evidence.verificationDocumentKind!==expectedKind?["A final invoice or contract is required; quotations and proformas are not sufficient."]:[]),
      ...(evidence.source.sourceReference.length>500?["Document reference exceeds the audit limit."]:[])];
    return result({stage:request.action,blockers:errors,document:document.data});
  }
  if(request.input.invoiceAddress||request.input.invoicePostalCode||request.input.role!==snapshot.role||evidence.extractionLimited||evidence.verificationDocumentKind!==expectedKind||evidence.source.sourceReference.length>500)
    return fail("INVALID_EVIDENCE");
  const derived=deriveLegalEntityDraft(request.input,evidence.source,evidence.review);
  if(!derived.ok)return fail(derived.code);
  const errors:string[]=[];
  if(!namesMatch(derived.draft.legalName,snapshot.legalName))errors.push("Document name does not match the verified legal entity.");
  if(!snapshot.verifiedVats.some(t=>t.id===request.taxRegistrationId&&t.jurisdictionCode===derived.draft.jurisdictionCode&&t.normalizedNumber===derived.draft.normalizedNumber))
    errors.push("Document VAT does not match a verified registration.");
  return result({stage:request.action,blockers:errors,evidenceMatches:!errors.length});
}
