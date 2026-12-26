import "server-only";
import {crc32} from "node:zlib";
import {fromBufferPromise} from "yauzl";
import JSZip from "jszip";
import {readExcelDocument,readWordDocument,readOfficeArchive} from "@/lib/documents/readOfficeDocument";
import type {AiAttachment} from "./documentText";
import {checkOfferFiles,maxDocuments,maxBatch,maxSource} from "./offerFiles";
import {digest,ensure,ImportError} from "./supplierImportServer";
import {readStaging} from "./offerStaging";

const types:Record<string,string>={
  pdf:"application/pdf",eml:"message/rfc822",
  docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
};
const ext=(name:string)=>name.split(".").pop()?.toLowerCase()||"";
async function unpack(files:File[]){
  const out:File[]=[];
  let used=0;
  function check(name:string,size:number){
    const error=checkOfferFiles([...out,{name,size}]);
    ensure(!error,error);
    ensure(ext(name)!=="zip","Nested ZIPs are not supported. Select the individual documents.");
    used+=size;
    ensure(used<=maxBatch,"Extracted files exceed 50 MB.");
  }
  for(const file of files){
    if(ext(file.name)!=="zip"){check(file.name,file.size);out.push(file);continue;}
    const archive=await fromBufferPromise(Buffer.from(await file.arrayBuffer()),{strictFileNames:true,validateEntrySizes:true});
    const before=out.length;
    try{
      ensure(archive.entryCount>0&&archive.entryCount<=30,"Use a ZIP containing up to 10 documents.");
      let seen=0;
      for await(const entry of archive.eachEntry()){
        const name=entry.fileName;
        const mode=(entry.externalFileAttributes>>>16)&0xf000;
        ensure(++seen<=30 && !entry.isEncrypted() && [0,8].includes(entry.compressionMethod) &&
          name.length<=320 && !/[\\:\p{Cc}\p{Cf}]/u.test(name) && !name.split("/").some(p=>p==="."||p==="..") &&
          (!mode||mode===(name.endsWith("/")?0x4000:0x8000)),"Use a ZIP with regular, unencrypted files only.");
        if(name.endsWith("/")){ensure(!entry.uncompressedSize,"Invalid directory.");continue;}
        const leaf=name.split("/").at(-1)!;
        check(leaf,entry.uncompressedSize);
        const stream=await archive.openReadStreamPromise(entry);
        const chunks:Buffer[]=[];
        let count=0,crc=0;
        for await(const part of stream){
          count+=part.length;
          ensure(count<=entry.uncompressedSize&&count<=maxSource,"ZIP size mismatch.");
          crc=crc32(part,crc);
          chunks.push(part);
        }
        ensure(count===entry.uncompressedSize&&(crc>>>0)===(entry.crc32>>>0),"Corrupt ZIP entry.");
        out.push(new File([new Uint8Array(Buffer.concat(chunks))],leaf));
      }
      ensure(out.length>before&&seen===archive.entryCount,"No usable documents in ZIP.");
    }finally{archive.close();}
  }
  return out;
}

function readEmail(data:Buffer){
  const message=new TextDecoder("utf-8",{fatal:true}).decode(data).replace(/\r\n/g,"\n");
  const split=message.indexOf("\n\n");
  const headers=message.slice(0,split).replace(/\n[ \t]+/g," ");
  const mime=headers.match(/^Content-Type:\s*([^\n;]+)/im)?.[1].trim().toLowerCase();
  const encoding=headers.match(/^Content-Transfer-Encoding:\s*([^\n]+)/im)?.[1].trim().toLowerCase();
  ensure(split>0&&split<32000&&/^(from|subject):/im.test(headers)&&(!mime||mime==="text/plain")&&
    (!encoding||["7bit","8bit"].includes(encoding))&&!message.includes("\0")&&!/^Content-Disposition:/im.test(headers),
    "For formatted emails or EML with attachments, paste the message and attach its files separately.");
  const body=message.slice(split+2).trim();
  ensure(body.length>0,"Paste the email and attach the files separately.");
  return headers.split("\n").filter(s=>/^(from|subject|date|message-id):/i.test(s)).join("\n")+"\n\n"+body;
}

async function documentPart(file:File,data:Buffer):Promise<AiAttachment>{
  const kind=ext(file.name);
  if(kind==="pdf"){
    ensure(data.subarray(0,5).toString("latin1")==="%PDF-","Choose a valid PDF.");
    return {kind:"pdf",fileName:file.name,content:"data:application/pdf;base64,"+data.toString("base64")};
  }
  let content="";
  if(kind==="eml")content=readEmail(data);
  else{
    const {names}=await readOfficeArchive(data);
    ensure(names.has("[Content_Types].xml")&&![...names].some(n=>/(?:vbaProject|\/(?:activeX|embeddings)\/|\.(?:bin|exe|js|zip)$)/i.test(n)),
      "Please remove macros and embedded objects or export a PDF.");
    const sections=kind==="xlsx"?await readExcelDocument(data,false):await readWordDocument(data);
    content=sections.map(s=>[s.title,...s.blocks.map(b=>"text" in b?b.text:b.rows.map(r=>r.join(" | ")).join("\n"))].join("\n")).join("\n");
  }
  ensure(content.trim(),"No readable text. Use a PDF or paste the relevant text.");
  return {kind:"text",fileName:file.name,content};
}

export async function offerBundle(form:FormData,actor:string,pack=false){
  const body=form.get("body")??"";
  ensure(typeof body==="string"&&body.length<=32000&&!body.includes("\0")&&form.getAll("body").length<=1,"Paste up to 32,000 characters.");
  const inline=form.getAll("file");
  ensure(form.getAll("staged").length<=1&&(!form.has("staged")||!inline.length)&&inline.every(x=>x instanceof File),"Choose one set of documents.");
  const inputs=form.has("staged")?await readStaging(actor,String(form.get("staged"))):inline as File[];
  const problem=checkOfferFiles(inputs);
  ensure(!problem,problem);
  const clean=body.trim().replace(/\r\n?/g,"\n");
  ensure(clean||inputs.length,"Paste an email or attach documents.");
  try{
    const files=await unpack(inputs);
    const attachments:AiAttachment[]=[];
    const manifest:{name:string;bytes:number;sha256:string}[]=[];
    const zip=new JSZip();
    let clipped=false;
    const bundle=files.length>1 || inputs.some(f=>ext(f.name)==="zip");
    let file:File|null=null;
    let remaining=90000;
    for(const f of files){
      const data=Buffer.from(await f.arrayBuffer());
      const hash=digest(data);
      ensure(!manifest.some(m=>m.sha256===hash),"A document appears twice. Remove the duplicate.");
      manifest.push({name:f.name,bytes:data.length,sha256:hash});
      const part=await documentPart(f,data);
      if(part.kind==="text"){
        const limit=Math.min(remaining,32000);
        if(part.content.length>limit)clipped=true;
        part.content=part.content.slice(0,limit);
        remaining-=part.content.length;
      }
      if(!pack)attachments.push(part);
      else if(bundle)zip.file(f.name,data,{createFolders:false});
      else file=new File([f],f.name,{type:types[ext(f.name)]});
    }
    if(pack&&bundle){
      const bytes=await zip.generateAsync({type:"arraybuffer",compression:"STORE",platform:"DOS"});
      file=new File([bytes],"supplier-documents.zip",{type:"application/zip"});
    }
    const hashes=manifest.map(m=>m.sha256).sort();
    const reviewId=digest(JSON.stringify([body,manifest]));
    const fingerprint=!hashes.length?digest(clean):hashes.length===1&&!clean?hashes[0]:digest(JSON.stringify([digest(clean),hashes]));
    return {body,file,fingerprint,reviewId,manifest,attachments,clipped};
  }catch(error){
    if(error instanceof ImportError)throw error;
    throw new ImportError("Cannot read a document. Use valid PDF, DOCX, XLSX, plain EML or an unencrypted ZIP of up to "+maxDocuments+" files.");
  }
}
