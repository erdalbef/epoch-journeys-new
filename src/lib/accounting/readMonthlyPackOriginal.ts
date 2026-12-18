import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { get } from "@vercel/blob";
import { readBoundedStream } from "@/lib/documents/readBoundedStream";
import { MAX_MONTHLY_ORIGINAL_BYTES, type PackOriginal } from "./monthlyAccountantPack";

async function readLocal(locator: string) {
  // Restrict legacy reads to canonical private application upload paths.
  if (!locator.startsWith("/uploads/") || locator.includes("\\") || locator.split("/").some(p=>p===".."||p===".")) throw new Error("Invalid local original");
  const uploads=await realpath(path.resolve(process.cwd(),"public","uploads"));
  if (uploads!==path.resolve(process.cwd(),"public","uploads")) throw new Error("Redirected uploads root");
  const absolute=path.resolve(process.cwd(),"public",locator.slice(1));
  const actual=await realpath(absolute);
  if(actual!==absolute || !actual.startsWith(uploads+path.sep)) throw new Error("Invalid local original");
  const info=await stat(actual);
  if(!info.isFile()||info.size<1||info.size>MAX_MONTHLY_ORIGINAL_BYTES)throw new Error("Invalid original size");
  const file=await open(actual,"r");
  try {
    const buffer=Buffer.alloc(info.size+1);
    const result=await file.read(buffer,0,buffer.length,0);
    if(result.bytesRead!==info.size)throw new Error("Original changed");
    return buffer.subarray(0,result.bytesRead);
  } finally {await file.close();}
}
export async function readMonthlyPackOriginal(original: PackOriginal): Promise<Uint8Array> {
  const locator=original.locator;
  if(!locator)throw new Error("Original unavailable");
  if(locator.startsWith("/uploads/"))return readLocal(locator);
  if(!/^https?:/i.test(locator)&&original.kind==="statement"&&original.legacyLocators?.length){
    const found:Uint8Array[]=[];
    for(const candidate of [...new Set(original.legacyLocators)])try{found.push(await readLocal(candidate));}catch{}
    if(found.length!==1)throw new Error("Legacy original unavailable or ambiguous");
    return found[0];
  }
  const u=new URL(locator);
  if(u.protocol!=="https:"||u.username||u.password||u.port||u.search||u.hash||u.href!==locator)throw new Error("Invalid original locator");
  const abortSignal=AbortSignal.timeout(15000);
  if(/^[a-z0-9-]+\.private\.blob\.vercel-storage\.com$/.test(u.hostname)){
    const r=await get(u.href,{access:"private",useCache:false,abortSignal});
    if(!r||r.statusCode!==200||!r.stream||r.blob.url!==locator||r.blob.size<1||r.blob.size>MAX_MONTHLY_ORIGINAL_BYTES){
      if(r?.stream)await r.stream.cancel().catch(()=>undefined);
      throw new Error("Original unavailable");
    }
    const bytes=await readBoundedStream(r.stream,MAX_MONTHLY_ORIGINAL_BYTES);
    if(bytes.length!==r.blob.size)throw new Error("Original changed");
    return bytes;
  }
  if(/^[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/.test(u.hostname)){
    const r=await fetch(u.href,{redirect:"error",cache:"no-store",signal:abortSignal});
    if(!r.ok||!r.body)throw new Error("Original unavailable");
    return readBoundedStream(r.body,MAX_MONTHLY_ORIGINAL_BYTES);
  }
  throw new Error("Unsupported original locator");
}
