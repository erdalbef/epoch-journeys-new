"use client";
import {checkOfferFiles,MB} from "@/lib/epoch-ai/offerFiles";

const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
async function request<T>(action:string,data:Record<string,string>,files:File[]=[]):Promise<T>{
  const form=new FormData();
  form.set("action",action);
  for(const [k,v] of Object.entries(data))form.set(k,v);
  for(const f of files)form.append("file",f);
  const response=await fetch("/api/admin/epoch-ai/supplier-import",{method:"POST",body:form,cache:"no-store"});
  const result=await response.json().catch(()=>null);
  if(!response.ok||!result||typeof result!=="object"){
    throw new Error(typeof result?.error==="string"?result.error:action==="save"?
      "Save status unknown. Check supplier history before retrying.":"Could not prepare these files. Check their size and format.");
  }
  return result as T;
}
export async function post<T>(action:string,data:Record<string,string>,files:File[]=[]):Promise<T>{
  const problem=checkOfferFiles(files);
  if(problem)throw new Error(problem);
  if(files.reduce((n,f)=>n+f.size,0)<=3.5*MB)return request<T>(action,data,files);
  const {put}=await import("@vercel/blob/client");
  const confirmation="PRIVATE_TEMPORARY_UPLOAD";
  const entries:{path:string;size:number;name:string;key:string;iv:string}[]=[];
  try{
    for(const f of files){
      const material=crypto.getRandomValues(new Uint8Array(32));
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const key=await crypto.subtle.importKey("raw",material,"AES-GCM",false,["encrypt"]);
      const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,await f.arrayBuffer());
      const ticket=await request<{path:string;token:string}>("stage",{confirmation,size:String(f.size)});
      entries.push({path:ticket.path,name:f.name,size:f.size,key:hex(material),iv:hex(iv)});
      const result=await put(ticket.path,new Blob([ciphertext]),{
        access:"private",token:ticket.token,contentType:"application/octet-stream",abortSignal:AbortSignal.timeout(120000)
      }).catch(()=>null);
      if(result?.pathname!==ticket.path)throw new Error("Private upload interrupted. Check your connection and try again.");
    }
    return await request<T>(action,{...data,staged:JSON.stringify(entries)});
  }catch(error){
    if(entries.length)await request("discard",{confirmation,staged:JSON.stringify(entries.map(e=>({...e,key:"0".repeat(64)})))}).catch(()=>undefined);
    throw error;
  }
}
