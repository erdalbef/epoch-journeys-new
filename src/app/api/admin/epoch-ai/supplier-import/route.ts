import { randomUUID } from "node:crypto";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { saveFinanceFile } from "@/lib/storage/finansFileStorage";
import { saveSupplierContractFile } from "@/lib/storage/supplierContractFileStorage";
import { maxHotelOfferRequestSize } from "@/lib/epoch-ai/receivedHotelOffer";
import { readHotelProcurementSchedule } from "@/lib/epoch-ai/hotelProcurementSchedule";
import { draftSchema, hotelTerms, id, scheduleRows, staySchema, validateImport } from "@/lib/epoch-ai/supplierDocumentImport";
import { actorFields, ensure, extract, history, ImportError, parse, previous } from "@/lib/epoch-ai/supplierImportServer";

import {offerBundle} from "@/lib/epoch-ai/offerBundle";
import {issueStage,readStaging} from "@/lib/epoch-ai/offerStaging";

export const runtime="nodejs";
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const day=(date:string)=>date?new Date(date+"T00:00:00Z"):null;
export async function POST(request:Request){
  const denied=await requireAdminApiAccess();
  if(denied)return denied;
  if(request.headers.get("origin")!==new URL(request.url).origin)return reply({error:"Same origin required."},403);
  const actorId=(await getServerSession(authOptions))?.user?.id;
  if(!actorId)return reply({error:"Admin identity required."},403);
  if(!await isRequestWithinLimit(request,maxHotelOfferRequestSize))return reply({error:"Direct upload too large. Reopen the importer and select the files again to use private upload."},413);
  let stored=false;
  try{
    const f=await request.formData().catch(()=>null);
    ensure(f,"Invalid form.");
    const value=(k:string)=>typeof f.get(k)==="string"?String(f.get(k)):"";
    const action=value("action");
    if(action==="stage"||action==="discard"){
      ensure(value("confirmation")==="PRIVATE_TEMPORARY_UPLOAD","Confirm temporary upload.");
      if(!checkRateLimit("supplier-stage:"+actorId,80,600000).allowed)return reply({error:"Please wait before uploading again."},429);
      if(action==="discard"){await readStaging(actorId,value("staged"),true);return reply({removed:true});}
      ensure(process.env.BLOB_READ_WRITE_TOKEN?.trim(),"Large uploads require the private Blob upload token. No files were sent.");
      return reply(await issueStage(actorId,Number(value("size"))));
    }
    if(action==="analyze"||action==="inspect"){
      ensure(value("confirmation")===(action==="inspect"?"INSPECT_ONLY":"ANALYZE_SOURCE"),"Confirm analysis first.");
      if(!checkRateLimit("supplier-analysis:"+actorId,6,600000).allowed)return reply({error:"Please wait before analyzing again."},429);
      const data=await offerBundle(f,actorId);
      const info={fingerprint:data.reviewId,sources:data.manifest.map(m=>m.name)};
      if(action==="inspect")return reply(info);
      return reply({...info,...await extract(data)});
    }
    if(action==="search"){
      const q=value("q").trim().slice(0,150);
      const sender=value("sender").trim().slice(0,254);
      const term={contains:q,mode:"insensitive" as const};
      const email={equals:sender,mode:"insensitive" as const};
      const suppliers=await db.supplier.findMany({
        where:{...(value("hotel")==="1"?{type:"HOTEL"}:{}),...((q||sender)?{OR:[
          ...(q?[{name:term},{legalName:term},{email:term},{code:term},{city:term}]:[]),
          ...(sender?[{email},{contacts:{some:{email}}}]:[]),
        ]}:{})},select:actorFields,orderBy:[{name:"asc"},{id:"asc"}],take:50,
      });
      return reply({suppliers});
    }
    const identity=id.safeParse(value("supplierId"));
    ensure(identity.success,"Choose a CRM supplier.");
    const supplierId=identity.data;
    const key=value("prior");
    if(action==="history"){
      const supplier=await db.supplier.findUnique({where:{id:supplierId},select:actorFields});
      ensure(supplier,"Supplier unavailable.");
      return reply({supplier,records:await history(db,supplierId)});
    }
    if(action==="previous")return reply(await previous(db,supplierId,key));
    ensure(action==="save" && value("confirmation")==="SAVE_REVIEWED_SUPPLIER_DOCUMENT","Review and approve before saving.");
    const parsed=draftSchema.safeParse(parse(value("draft")));
    ensure(parsed.success,"Review the dates, terms and payment fields.");
    const d=parsed.data;
    const scoped=staySchema.nullable().safeParse(f.has("scope")?(parse(value("scope"))??false):null);
    ensure(scoped.success,"Choose a valid saved tour stay.");
    const scope=scoped.data;
    const supplier=await db.supplier.findUnique({where:{id:supplierId},select:actorFields});
    ensure(supplier && JSON.stringify(supplier)===value("reviewedSupplier"),"Supplier has changed. Select the supplier again.");
    const prior=key?await previous(db,supplierId,key):undefined;
    ensure(!prior || prior.stamp===value("stamp"),"The earlier record changed. Review it again.");
    const error=validateImport(d,supplier.type==="HOTEL",scope,prior);
    ensure(!error,error);
    const {file,body,fingerprint,reviewId,manifest}=await offerBundle(f,actorId,true);
    if(f.has("fingerprint")||manifest.length>1||file?.type==="application/zip"||f.has("staged"))
      ensure(value("fingerprint")===reviewId,"Source changed. Review the documents again.");
    const legacy=manifest.length===1&&body.trim()?manifest[0].sha256:null;
    const same={supplierId,OR:[{sourceFingerprint:fingerprint},...(legacy?[{sourceFingerprint:legacy,sourceBody:body}]:[])]};
    const existing=()=>db.supplierCommercialEvidence.findFirst({where:same,select:{id:true}});
    if(await existing())return reply({error:"This source is already recorded for this supplier. Check the history."},409);
    const contract=d.kind!=="OFFER";
    const sourceDate=day(d.received)!;
    const validFrom=day(d.validFrom),validTo=day(d.validTo),currency=d.currency||null;
    const safeFileName=file?.name.replace(/[^a-z0-9._-]/gi,"_")||"";
    if(file)ensure(process.env.BLOB_READ_WRITE_TOKEN?.trim() || process.env.VERCEL_OIDC_TOKEN?.trim(),"Private file storage is unavailable.");
    // Retain private uploads for reconciliation if the commit outcome is uncertain.
    const master=file && contract?await saveSupplierContractFile({file,supplierId,safeFileName}):null;
    const offer=file && !contract?await saveFinanceFile({file,safeFileName,year:sourceDate.getUTCFullYear(),month:sourceDate.getUTCMonth()+1}):null;
    stored=Boolean(master||offer);
    const result=await db.$transaction(async tx=>{
      if(scope){
        const {tourId,stay:[city,start,end]}=scope;
        await tx.$queryRaw`SELECT "id" FROM "Tour" WHERE "id" = ${tourId} FOR UPDATE`;
        const tour=await tx.tour.findUnique({where:{id:tourId},select:{hotelProcurementSchedule:true}});
        ensure(readHotelProcurementSchedule(tour?.hotelProcurementSchedule)?.stays.some(s=>!s.ferry && s.city===city && s.checkIn===start && s.checkOut===end),
          "The saved tour stay has changed. Refresh before importing.");
      }
      await tx.$queryRaw`SELECT "id" FROM "Supplier" WHERE "id" = ${supplierId} FOR UPDATE`;
      const current=await tx.supplier.findUnique({where:{id:supplierId},select:actorFields});
      ensure(JSON.stringify(current)===value("reviewedSupplier"),"Supplier details changed. Refresh first.");
      ensure(!await tx.supplierCommercialEvidence.findFirst({where:same,select:{id:true}}),"Source already recorded.");
      if(prior)ensure((await previous(tx,supplierId,key)).stamp===prior.stamp,"Previous terms changed. Review again.");
      const parent=d.kind==="AMENDMENT"?prior?.contractId:null;
      if(parent)ensure(!await tx.supplierContract.findFirst({where:{previousVersionId:parent},select:{id:true}}),"A newer version exists. Check the contract history.");
      const rows=scheduleRows(d);
      const deposits=d.payments.filter(p=>p.kind==="DEPOSIT");
      const deposit=deposits.length===1?deposits[0]:undefined;
      const created=contract?await tx.supplierContract.create({data:{
        supplierId,title:d.subject,reference:d.reference||null,status:"DRAFT",validFrom,validTo,currency,
        version:parent && prior?prior.version+1:1,previousVersionId:parent,
        paymentTerms:d.payment||null,cancellationTerms:d.cancellation||null,
        depositRequired:deposits.length?true:null,depositAmount:deposit?.amount||null,depositPercent:deposit?.percent||null,
        paymentSchedule:{create:rows},
        notes:[d.service,d.rates,d.taxes,d.validity,d.other,d.cancellationDate && "Cancel by "+d.cancellationDate,
          d.releaseDate && "Release by "+d.releaseDate].filter(Boolean).join("\n"),
        ...(master?{documentUrl:master.storagePath,originalFileName:master.originalFileName,storedFileName:master.storedFileName,mimeType:master.mimeType,fileSize:master.fileSize}:{}),
      },select:{id:true}}):null;
      const documentId=offer?randomUUID():null;
      if(offer && documentId){
        const {originalFileName,storedFileName,storagePath,mimeType,fileSize}=offer;
        const document={originalFileName,storedFileName,storagePath,mimeType,fileSize};
        await tx.financeDocument.create({data:{...document,id:documentId,type:"OTHER",title:d.subject,
          documentDate:sourceDate,supplierId,tourId:scope?.tourId,uploadedById:actorId}});
      }
      // Only actual hotel offers enter the stay rate workflow. Draft contracts never replace a quote.
      const manual=scope && !contract?{manualHotelTourId:scope.tourId,manualHotelStayKey:JSON.stringify(scope.stay)}:null;
      const latest=manual?await tx.supplierCommercialEvidence.findFirst({where:{supplierId,...manual},orderBy:{version:"desc"},select:{id:true,version:true}}):null;
      const evidence=await tx.supplierCommercialEvidence.create({data:{
        supplierId,sourceFingerprint:fingerprint,...manual,contractId:created?.id,sourceDocumentId:documentId,sourceDate,
        sourceType:contract?"FORMAL_CONTRACT":file?"QUOTATION_ATTACHMENT":"EMAIL_BODY",
        sourceSender:d.sender||null,sourceSubject:d.subject,sourceMessageId:d.messageId||null,
        sourceReference:d.reference||d.messageId||d.subject,sourceBody:body.trim()?body:null,
        version:latest?latest.version+1:parent && prior?prior.version+1:1,
        previousEvidenceId:latest?.id??(parent && key.startsWith("e:")?key.slice(2):null),
        scopeDescription:d.service,validFrom,validTo,currency,reviewedTerms:manual?hotelTerms(d):d,
        recordedById:actorId,reviewedById:actorId,reviewedAt:new Date(),reviewStatus:"TERMS_VERIFIED",acceptanceStatus:"NOT_ESTABLISHED",
        events:{create:{actorId,eventType:"SUPPLIER_DOCUMENT_IMPORTED",newStatus:"TERMS_VERIFIED",
          detail:JSON.stringify({draft:d,scope,comparedWith:key||null,stamp:prior?.stamp,supplier,filename:file?.name,manifest})}},
      },select:{id:true}});
      return {id:evidence.id,contractId:created?.id,payments:contract?rows.length:0};
    });
    return reply(result,201);
  }catch(e){
    if(stored)console.error("SUPPLIER_IMPORT_CHECK_PRIVATE_UPLOAD",actorId);
    const message=e instanceof ImportError?e.message:"Could not confirm the operation. Check supplier history before retrying.";
    return reply({error:message+(stored?" Check private storage before retrying.":"")},e instanceof ImportError?400:503);
  }
}
