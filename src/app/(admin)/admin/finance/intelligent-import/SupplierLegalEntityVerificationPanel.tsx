"use client";
import { useEffect,useRef,useState } from "react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import type { SupplierLegalEntityHistory } from "@/lib/epoch-ai/finance/supplierLegalEntityHistory";
import { verificationResponseSchema, officialEvidenceSchema, officialVerificationReceiptSchema, type OfficialVerificationApproval, type OfficialVerificationReceipt, type VerificationTarget, type VerificationRequest, type VerificationResponse } from "@/lib/epoch-ai/finance/supplierLegalEntityVerification";
import type { LegalEntityCandidate } from "@/lib/epoch-ai/finance/supplierLegalEntityDraft";

export type VerificationDocumentOption={id:string;label:string};
const labels={CONTRACTING:"Contracting entity",INVOICING:"Invoicing entity",PAYMENT_BENEFICIARY:"Payment beneficiary"};
const emptyOfficial={authority:"",officialUrl:"",reference:"",reviewedOn:"",legalName:"",jurisdictionCode:"",registrationNumber:""};
const fieldLabels={authority:"Official authority / registry",officialUrl:"Official HTTPS reference (no query or access token)",reference:"Registry result / reference number",
  reviewedOn:"Date independently reviewed",legalName:"Legal name shown by official record",jurisdictionCode:"Country code (e.g. PT)"};
const fieldClass="w-full rounded border border-slate-300 bg-white p-2 text-sm";
export default function SupplierLegalEntityVerificationPanel({history,documents}:{
  history:SupplierLegalEntityHistory;documents:VerificationDocumentOption[];
}){
  const options:{selector:VerificationTarget;label:string}[]=[];
  for(const r of history.roles){
    const base={supplierId:history.supplierId,legalEntityId:r.legalEntityId};
    if(!options.some(o=>o.selector.target==="ENTITY"&&o.selector.legalEntityId===r.legalEntityId)){
      options.push({selector:{...base,target:"ENTITY",targetId:r.legalEntityId},label:`Legal company identity — ${r.legalName} (${r.entityStatus})`});
      for(const t of history.taxes.filter(t=>t.legalEntityId===r.legalEntityId)){
        options.push({selector:{...base,target:"TAX_REGISTRATION",targetId:t.taxRegistrationId},label:`${t.taxKind==="VAT"?"VAT registration":"Tax registration"} — ${t.taxNumber} (${t.status})`});
      }
    }
    options.push({selector:{...base,target:"ROLE_ASSIGNMENT",targetId:r.roleAssignmentId},label:`${labels[r.role]} — ${r.legalName} (${r.roleStatus})`});
  }
  const [selected,setSelected]=useState("");
  const option=options.find(o=>o.selector.target+":"+o.selector.targetId===selected);
  const [prepared,setPrepared]=useState<VerificationResponse|null>(null);
  const [checked,setChecked]=useState<VerificationResponse|null>(null);
  const [doc,setDoc]=useState<Extract<VerificationResponse,{stage:"PREPARE_DOCUMENT"}>|null>(null);
  const [official,setOfficial]=useState(emptyOfficial);
  const [attested,setAttested]=useState(false);
  const [explicitApproval,setExplicitApproval]=useState(false);
  const [receipt,setReceipt]=useState<OfficialVerificationReceipt|null>(null);
  const [saveUncertain,setSaveUncertain]=useState(false);
  const [contract,setContract]=useState("");
  const [nameIndex,setNameIndex]=useState("");
  const [vatIndex,setVatIndex]=useState("");
  const [vatId,setVatId]=useState("");
  const [relationReviewed,setRelationReviewed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  function reset(){
    setPrepared(null);setChecked(null);setDoc(null);setOfficial(emptyOfficial);setAttested(false);setExplicitApproval(false);setReceipt(null);
    setContract("");setNameIndex("");setVatIndex("");setVatId("");setRelationReviewed(false);setError("");
  }
  async function request(body:VerificationRequest|OfficialVerificationApproval){
    if(active.current||!option||saveUncertain)return;
    const controller=new AbortController();active.current=controller;setBusy(true);setError("");setChecked(null);setExplicitApproval(false);
    const timer=window.setTimeout(()=>controller.abort(),25000);
    try{
      const res=await fetch("/api/admin/epoch-ai/finance/supplier-legal-entity-verification",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store",signal:controller.signal,
      });
      if(!res.ok)throw new Error("Review failed");
      if(body.action==="APPROVE_OFFICIAL"){
        const saved=officialVerificationReceiptSchema.parse(await res.json());
        if(JSON.stringify(saved.selector)!==JSON.stringify(body.selector)||controller.signal.aborted)throw new Error("Receipt mismatch");
        setReceipt(saved);setPrepared(null);setDoc(null);setOfficial(emptyOfficial);setAttested(false);
        return;
      }
      const data=verificationResponseSchema.parse(await res.json());
      if(data.stage!==body.action || JSON.stringify(data.snapshot.selector)!==JSON.stringify(body.selector) ||
        ("snapshotToken" in body&&body.snapshotToken!==data.snapshotToken))throw new Error("Response mismatch");
      if(data.stage==="PREPARE_DOCUMENT"&&(body.action!=="PREPARE_DOCUMENT"||data.document.source.supplierId!==body.selector.supplierId||
        data.document.source.contractId!==body.contractId||data.document.writeEnabled))throw new Error("Document mismatch");
      if(controller.signal.aborted)return;
      if(data.stage==="PREPARE")setPrepared(data);
      else if(data.stage==="PREPARE_DOCUMENT")setDoc(data);
      else setChecked(data);
     }catch{if(!controller.signal.aborted||active.current===controller){
      if(body.action==="APPROVE_OFFICIAL"){
        setSaveUncertain(true);setError("Save outcome not confirmed. Refresh legal entity history and inspect the audit events before any further action. Do not resubmit.");
      }else setError("Review could not be completed. Refresh the selected record and prepare again.");
      setPrepared(null);setDoc(null);}}
    finally{window.clearTimeout(timer);if(active.current===controller){active.current=null;setBusy(false);}}
  }
  const snapshot=prepared?.snapshot;
  const allowed=!!prepared&&!prepared.blockers.length;
  const documentOptions=new Map(documents.map(d=>[d.id,d.label]));
  for(const e of history.events)if(e.legalEntityId===option?.selector.legalEntityId&&e.sourceContractId)
    documentOptions.set(e.sourceContractId,e.sourceReference||e.sourceContractId);
  const selectedCandidate=(field:LegalEntityCandidate["field"],index:string)=>doc?.document.candidates.find(c=>c.field===field&&String(c.candidateIndex)===index);
  const name=selectedCandidate("legalName",nameIndex),vat=selectedCandidate("taxNumber",vatIndex);
  const selectedVat=snapshot?.verifiedVats.find(t=>t.id===vatId);
  const validOfficial=officialEvidenceSchema.safeParse({...official,independentlyReviewed:attested});
  function changeOfficial(key:keyof typeof emptyOfficial,value:string){
    setOfficial(old=>({...old,[key]:value}));setAttested(false);setChecked(null);setExplicitApproval(false);
  }
  const officialApprovalReady=!!checked&&checked.stage==="CHECK_OFFICIAL"&&checked.approvalAvailable&&!!checked.evidenceCheckToken&&
    validOfficial.success&&!!prepared&&!!option&&!snapshot?.role&&!receipt&&!saveUncertain;
  if(!options.length)return null;
  return <section className="space-y-3 rounded border border-slate-200 bg-white p-3 text-sm" aria-label="Independent legal entity verification">
    <h6 className="font-semibold">Independent Verification Review</h6>
    <p className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">Each identity and role is reviewed separately. Official company and VAT approvals require a separately authorized local pilot; all commercial and payment roles remain locked.</p>
    <label className="block">Select a record to review
      <select className={fieldClass} value={selected} disabled={busy||saveUncertain||!!receipt} onChange={e=>{reset();setSelected(e.target.value);}}>
        <option value="">Select legal identity, tax registration or relationship</option>
        {options.map(o=><option key={o.selector.target+":"+o.selector.targetId} value={o.selector.target+":"+o.selector.targetId}>{o.label}</option>)}
      </select>
    </label>
    <button type="button" className={actionButtonClass("review")} disabled={!option||busy||saveUncertain||!!receipt} onClick={()=>{if(option){reset();void request({action:"PREPARE",selector:option.selector});}}}>
      {busy?"Processing…":"Prepare verification review"}
    </button>
    {error&&<p role="alert" className="text-red-800">{error}</p>}
    {snapshot&&prepared&&option&&<div className="space-y-2">
      <p className="font-medium">{snapshot.legalName} — {snapshot.targetStatus}</p>
      {snapshot.tax&&<p>Tax registration: {snapshot.tax.taxNumber} ({snapshot.tax.jurisdictionCode})</p>}
      {snapshot.role&&<p>Relationship: {labels[snapshot.role]}. Company identity: {snapshot.entityStatus}. Verified VAT registrations: {snapshot.verifiedVats.length}.</p>}
      {!snapshot.role&&!snapshot.tax&&<p>Registered country: {snapshot.registrationCountryCode||"Not recorded"} | Company registration no.: {snapshot.companyRegistrationNumber||"Not recorded"}</p>}
      {prepared.blockers.map(b=><p key={b} className="text-amber-800">{b}</p>)}
      {allowed&&!snapshot.role&&<div className="space-y-2">
        <p className="font-semibold">{snapshot.tax?"Official tax registration evidence":"Official company registry evidence"}</p>
        <p>Review the independent official source yourself. Enter the values shown in that source, not values copied from the invoice or CRM. Epoch does not open or authenticate the registry site or validate the registration.</p>
        <div className="grid gap-2 md:grid-cols-2">
          {(Object.keys(emptyOfficial) as (keyof typeof emptyOfficial)[]).map(k=><label key={k} className="block text-slate-700">
            {k==="registrationNumber"?(snapshot.tax?"VAT number shown by official record":"Company registration number shown by official record"):fieldLabels[k]}
            <input className={fieldClass} disabled={busy} type={k==="reviewedOn"?"date":k==="officialUrl"?"url":"text"} autoComplete="off" maxLength={k==="jurisdictionCode"?2:k==="legalName"?250:k==="officialUrl"?220:k==="registrationNumber"?120:100} value={official[k]} onChange={e=>changeOfficial(k,e.target.value)}/>
          </label>)}
        </div>
        <label className="flex gap-2"><input type="checkbox" checked={attested} disabled={busy} onChange={e=>{setAttested(e.target.checked);setChecked(null);setExplicitApproval(false);}}/>I reviewed the independent official record and confirm that these details are taken from it.</label>
        <button type="button" className={actionButtonClass("review")} disabled={busy||!validOfficial.success} onClick={()=>{if(validOfficial.success)void request({action:"CHECK_OFFICIAL",selector:option.selector,snapshotToken:prepared.snapshotToken,evidence:validOfficial.data});}}>Check official evidence</button>
      </div>}
      {allowed&&snapshot.role&&snapshot.role!=="PAYMENT_BENEFICIARY"&&<div className="space-y-2">
        <p className="font-semibold">Commercial relationship evidence</p>
        <p>Select the original saved {snapshot.role==="INVOICING"?"invoice":"contract"} that establishes this relationship. Use Review Existing Documents to load more attachments.</p>
        <select aria-label="Original saved document" className={fieldClass} value={contract} disabled={busy} onChange={e=>{setContract(e.target.value);setDoc(null);setChecked(null);setRelationReviewed(false);}}>
          <option value="">Select saved document</option>{[...documentOptions].map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select>
        <button type="button" className={actionButtonClass("review")} disabled={busy||!contract} onClick={()=>{setDoc(null);setNameIndex("");setVatIndex("");setVatId("");setRelationReviewed(false);void request({action:"PREPARE_DOCUMENT",selector:option.selector,snapshotToken:prepared.snapshotToken,contractId:contract});}}>Prepare original evidence</button>
        {doc&&<div className="space-y-2 rounded border p-2">
          <a className="underline" target="_blank" rel="noopener noreferrer" href={`/api/admin/suppliers/${encodeURIComponent(history.supplierId)}/contracts/${encodeURIComponent(doc.document.source.contractId)}/file`}>Open original document — {doc.document.source.sourceReference}</a>
          <p className="break-all text-xs">SHA-256: {doc.document.source.sourceFingerprint}</p>
          {doc.blockers.map(b=><p key={b} className="text-amber-800">{b}</p>)}
          {!doc.blockers.length&&<>
            {(["legalName","taxNumber"] as const).map(field=><label key={field} className="block">{field==="legalName"?"Select company name in original":"Select VAT in original"}
              <select className={fieldClass} disabled={busy} value={field==="legalName"?nameIndex:vatIndex} onChange={e=>{(field==="legalName"?setNameIndex:setVatIndex)(e.target.value);setRelationReviewed(false);setChecked(null);}}>
                <option value="">Select evidence</option>{doc.document.candidates.filter(c=>c.field===field).map(c=><option key={c.candidateIndex} value={c.candidateIndex}>{c.value} — line {c.sourceLine} ({c.attribution})</option>)}
              </select></label>)}
            <label className="block">Corresponding verified VAT registration<select className={fieldClass} disabled={busy} value={vatId} onChange={e=>{setVatId(e.target.value);setRelationReviewed(false);setChecked(null);}}>
              <option value="">Select verified VAT</option>{snapshot.verifiedVats.map(t=><option key={t.id} value={t.id}>{t.taxNumber} ({t.jurisdictionCode})</option>)}
            </select></label>
            <label className="flex gap-2"><input type="checkbox" disabled={busy} checked={relationReviewed} onChange={e=>{setRelationReviewed(e.target.checked);setChecked(null);}}/>I reviewed the original and confirm the identity, VAT and actual commercial role belong to this supplier and legal entity.</label>
            <button type="button" className={actionButtonClass("review")} disabled={busy||!name||!vat||!selectedVat||!relationReviewed} onClick={()=>{
              if(!name||!vat||!selectedVat||!relationReviewed||!snapshot.role||snapshot.role==="PAYMENT_BENEFICIARY")return;
              void request({action:"CHECK_DOCUMENT",selector:option.selector,snapshotToken:prepared.snapshotToken,relationshipReviewed:true,taxRegistrationId:selectedVat.id,input:{
                source:doc.document.source,role:snapshot.role,jurisdictionCode:selectedVat.jurisdictionCode,
                legalName:{candidateIndex:name.candidateIndex,expectedValue:name.value},vat:{candidateIndex:vat.candidateIndex,expectedValue:vat.value},
                invoiceAddress:null,invoicePostalCode:null,originalDocumentReviewed:true,sameEntityEvidenceReviewed:true,
              }});
            }}>Check relationship evidence</button>
          </>}
        </div>}
      </div>}
      {checked&&"evidenceMatches" in checked&&<div role="status" className="rounded border bg-slate-50 p-2">
        <p className="font-semibold">{checked.evidenceMatches?"Evidence fields match — verification not performed":"Evidence review requires attention"}</p>
        {checked.blockers.map(b=><p key={b} className="text-amber-800">{b}</p>)}
        <p>No record, approval or audit event has been saved.</p>
      </div>}
      {officialApprovalReady&&<label className="flex gap-2 rounded border border-amber-300 bg-amber-50 p-2">
        <input type="checkbox" checked={explicitApproval} disabled={busy} onChange={e=>setExplicitApproval(e.target.checked)}/>
        I explicitly approve verification of this selected record only, based on the independently reviewed official evidence above. I understand this saves the status and an immutable audit event.
      </label>}
      <button type="button" className={actionButtonClass("confirm")} disabled={busy||!officialApprovalReady||!explicitApproval} onClick={()=>{
        if(!officialApprovalReady||!explicitApproval||!validOfficial.success||checked?.stage!=="CHECK_OFFICIAL"||!checked.evidenceCheckToken)return;
        void request({action:"APPROVE_OFFICIAL",selector:option.selector,snapshotToken:prepared.snapshotToken,evidence:validOfficial.data,
          evidenceCheckToken:checked.evidenceCheckToken,approved:true});
      }}>{officialApprovalReady?"Approve & verify selected record":"Approve & verify — locked"}</button>
    </div>}
    {receipt&&<div role="status" className="rounded border border-green-300 bg-green-50 p-2">
      <p className="font-semibold">Selected record verified — administrator-reviewed official evidence</p>
      <p>Only the selected company identity or VAT record changed. Commercial relationships and payment beneficiary are unchanged.</p>
      <p className="break-all">Audit event: {receipt.auditEventId}</p>
      <p>Refresh legal entity history before reviewing the next record. Do not submit again.</p>
    </div>}
    <p className="text-slate-600">Payment beneficiary verification remains locked and is not established by this review.</p>
  </section>;
}
