import "server-only";
import { createHash } from "node:crypto";
import { approvedLocalDraftDatabase } from "./supplierLegalEntityDraftPilot";
import { namesMatch, type OfficialEvidence, type VerificationSnapshot, type VerificationTarget } from "./supplierLegalEntityVerification";

const scope={
  supplierId:"cmtgzphzg0000c1ngzikg8q9j",
  legalEntityId:"85d7b630-cd59-4e23-9b9f-b2815ca74b1d",
  taxRegistrationId:"d42a533e-4491-4ab5-b3d6-40c06d0a3424",
  legalName:"Vasco Filipe Perfeiro - Empreendimentos Turisticos e Hoteleiro, LDA",
  jurisdiction:"PT",vat:"503173991",
};
export function officialVerificationPilotEnabled(){
  return approvedLocalDraftDatabase() &&
    process.env.EPOCH_SUPPLIER_OFFICIAL_VERIFICATION_PILOT==="APPROVED-1P-HOTEL-REGINA" &&
    !process.env.EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_PILOT && !process.env.EPOCH_SUPPLIER_LEGAL_ENTITY_DRAFT_RELEASE;
}
export function officialVerificationTargetAllowed(s:VerificationTarget){
  return s.supplierId===scope.supplierId&&s.legalEntityId===scope.legalEntityId&&
    (s.target==="ENTITY"&&s.targetId===scope.legalEntityId || s.target==="TAX_REGISTRATION"&&s.targetId===scope.taxRegistrationId);
}
export function officialVerificationScopeMatches(s:VerificationSnapshot,e:OfficialEvidence){
  return officialVerificationTargetAllowed(s.selector)&&namesMatch(s.legalName,scope.legalName)&&
    e.jurisdictionCode===scope.jurisdiction&&
    (s.selector.target==="ENTITY" || s.tax?.jurisdictionCode===scope.jurisdiction&&s.tax.taxKind==="VAT"&&s.tax.normalizedNumber===scope.vat);
}
// Binds the form comparison to the selected snapshot, not an authorization credential.
// The write service repeats the complete evidence comparison inside its transaction.
export function officialEvidenceCheckToken(snapshotToken:string,evidence:OfficialEvidence){
  return createHash("sha256").update(JSON.stringify({snapshotToken,evidence})).digest("hex");
}
