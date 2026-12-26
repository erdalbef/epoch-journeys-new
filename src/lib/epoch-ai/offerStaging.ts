import "server-only";
import {createDecipheriv,randomUUID} from "node:crypto";
import {del,get} from "@vercel/blob";
import {generateClientTokenFromReadWriteToken} from "@vercel/blob/client";
import {z} from "zod";
import {readBoundedStream} from "@/lib/documents/readBoundedStream";
import {checkOfferFiles,maxDocuments,maxSource} from "./offerFiles";
import {digest,ensure,ImportError,parse} from "./supplierImportServer";

// Only an authenticated admin may obtain a short-lived, one-path private token.
// Staged files contain AES-GCM ciphertext. The key travels in the final admin POST only.
const prefix=(actor:string)=>"offer-staging/"+digest(actor)+"/";
const staging=z.array(z.object({
  name:z.string().max(160), size:z.number().int().positive().max(maxSource),
  path:z.string().max(180), key:z.string().regex(/^[0-9a-f]{64}$/), iv:z.string().regex(/^[0-9a-f]{24}$/)
}).strict()).min(1).max(maxDocuments);
export async function issueStage(actor:string,size:number){
  ensure(Number.isSafeInteger(size)&&size>0&&size<=maxSource,"Check the upload size.");
  const path=prefix(actor)+Date.now()+"-"+randomUUID()+".bin";
  const token=await generateClientTokenFromReadWriteToken({
    pathname:path, maximumSizeInBytes:size+16,allowedContentTypes:["application/octet-stream"],
    validUntil:Date.now()+300000,allowOverwrite:false,addRandomSuffix:false
  });
  return {path,token};
}
export function checkedStaging(actor:string,raw:string){
  const result=staging.safeParse(parse(raw));
  ensure(result.success,"Invalid temporary upload. Select the files again.");
  const error=checkOfferFiles(result.data);
  ensure(!error,error);
  const start=prefix(actor);
  for(const {path} of result.data){
    const suffix=path.slice(start.length);
    const age=Date.now()-Number(suffix.slice(0,13));
    ensure(path.startsWith(start)&&/^\d{13}-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.bin$/.test(suffix)&&age>=-30000&&age<900000,
      "Temporary upload unavailable or expired. Select the files again.");
  }
  return result.data;
}
export async function readStaging(actor:string,raw:string,discard=false){
  const entries=checkedStaging(actor,raw);
  const files:File[]=[];
  try{
    if(discard)return files;
    for(const item of entries){
      const r=await get(item.path,{access:"private",useCache:false,abortSignal:AbortSignal.timeout(30000)});
      if(!r||r.statusCode!==200||!r.stream||r.blob.pathname!==item.path||r.blob.size!==item.size+16){
        await r?.stream?.cancel().catch(()=>undefined);
        throw Error();
      }
      const sealed=Buffer.from(await readBoundedStream(r.stream,item.size+16));
      if(sealed.length!==item.size+16)throw Error();
      const aes=createDecipheriv("aes-256-gcm",Buffer.from(item.key,"hex"),Buffer.from(item.iv,"hex"));
      aes.setAuthTag(sealed.subarray(item.size));
      const plain=Buffer.concat([aes.update(sealed.subarray(0,item.size)),aes.final()]);
      files.push(new File([new Uint8Array(plain)],item.name));
    }
    return files;
  }catch{throw new ImportError("Could not verify the private upload. Select the original files again.");}
  finally{
    try{await del(entries.map(e=>e.path));}
    catch{console.error("OFFER_ENCRYPTED_TEMP_CLEANUP_PENDING");}
  }
}
