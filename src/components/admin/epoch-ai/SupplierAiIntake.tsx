"use client";

import {useState} from "react";
import {actionButtonClass as button} from "@/components/shared/button/actionButtonStyles";
import {readHotelOfferResponse,validateHotelOfferAttachment} from "@/lib/epoch-ai/receivedHotelOffer";
import type {Registration,Match} from "@/lib/epoch-ai/supplierRegistration";

export type SupplierProposal={
  draft:Registration;token:string;expires:number;references?:{title:string;url:string}[];
};
export async function requestSupplierProposal(mode:"public"|"private",value:string,file?:File|null,hotelOnly=false){
      const data=new FormData();
      data.set("mode",mode);
      data.set("confirmation","PREPARE_SUPPLIER_ONLY");
      data.set("body",value.trim());
      if(hotelOnly)data.set("hotelOnly","1");
      if(mode==="private"&&file){validateHotelOfferAttachment(file);data.set("file",file);}
      const response=await fetch("/api/admin/epoch-ai/supplier-registration",{method:"POST",body:data,cache:"no-store"});
      const prepared=await readHotelOfferResponse<SupplierProposal|{matches:Match[]}>(response,"Unable to prepare this supplier. Nothing was saved.");
      return prepared;
}
type Props={
  hotelOnly?:boolean;
  seed?:{name:string;city:string;service:string};
  onDraft:(proposal:SupplierProposal)=>void;
  onMatch:(matches:Match[])=>void;
  manual:()=>void;
  blocked:boolean;
};
export default function SupplierAiIntake({seed,hotelOnly,onDraft,onMatch,manual,blocked}:Props){
  const [mode,setMode]=useState<"public"|"private">(seed?"private":"public");
  const [name,setName]=useState("");
  const [text,setText]=useState(seed?[seed.name,seed.city,seed.service].filter(Boolean).join(" - "):"");
  const [file,setFile]=useState<File>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const lookup=mode==="public";
  const input="mt-2 block w-full rounded-lg border border-slate-400 bg-white px-3 py-2 font-normal text-slate-950 focus:outline-blue-700";
  function reset(){
    setError("");onMatch([]);
  }
  async function prepare(){
    if(busy||blocked)return;
    reset();setBusy(true);
    try{
      const prepared=await requestSupplierProposal(mode,lookup?name:text,file,hotelOnly);
      if("matches" in prepared){onMatch(prepared.matches);return;}
      if(!prepared.token||!prepared.draft)throw Error("Please clarify the supplier and service.");
      onDraft(prepared);
    }catch(e){setError(e instanceof Error?e.message:"Supplier preparation failed.");}
    finally{setBusy(false);}
  }
  return <fieldset disabled={blocked||busy} className="min-w-0 space-y-3 rounded-2xl border border-blue-200 bg-white p-5 shadow-sm">
    <div>
      <h2 className="text-lg font-semibold text-slate-950">{seed?"Prepare the missing supplier with Epoch AI":"Add a supplier with Epoch AI"}</h2>
      <p className="mt-1 text-slate-600">Epoch AI identifies services, proposes a category and checks Supplier CRM. You decide what to save.</p>
    </div>
    {!seed&&<div className="flex flex-wrap gap-2">
      <button type="button" aria-pressed={lookup} className={button(lookup?"review":"secondary")}
        onClick={()=>{reset();setFile(undefined);setMode("public");}}>Supplier name</button>
      <button type="button" aria-pressed={!lookup} className={button(!lookup?"review":"secondary")}
        onClick={()=>{reset();setMode("private");}}>Note, email or document</button>
    </div>}
    {lookup?<label className="block font-medium">Public business name and optional city
      <input className={input} maxLength={180} value={name} placeholder="e.g. Avila Spaces, Lisbon"
        onChange={e=>{reset();setName(e.target.value);}}/>
    </label>:<>
      <label className="block font-medium">{seed?"Details from this offer":"Describe the supplier or paste the email"}
        <textarea className={input} rows={seed?2:4} value={text} maxLength={32000}
          placeholder="Avila Spaces in Lisbon provides our registered office and mail handling."
          onChange={e=>{reset();setText(e.target.value);}}/>
      </label>
      {!seed&&<label className="block font-medium">Optional PDF or DOCX up to 4 MB
        <input type="file" className={input} accept=".pdf,.docx" onChange={e=>{reset();setFile(e.target.files?.[0]);}}/>
      </label>}
    </>}
    <p className="text-xs text-slate-600">{lookup?
      "If no exact CRM match is found, the public name goes to Brave Search and search results go to OpenAI. Check the sources before approval.":
      "Epoch AI sends the displayed text and any selected file to OpenAI. No web search. Remove bank details and unrelated personal data."} Analysis may incur charges.</p>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" disabled={busy||(lookup?!name.trim():!text.trim()&&!file)} className={button("review")} onClick={()=>void prepare()}>
        {busy?"Preparing supplier…":"Prepare supplier with Epoch AI"}
      </button>
      <button type="button" className={button("secondary")} onClick={manual}>Enter manually</button>
    </div>
    {busy&&<p role="status">Checking the supplier and services…</p>}
    {error&&<p role="alert" className="font-medium text-red-800">{error}</p>}
  </fieldset>;
}
