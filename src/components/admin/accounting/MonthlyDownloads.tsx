"use client";

import { useRef, useState } from "react";
import { Download } from "lucide-react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";

type Copy = "admin" | "office" | "proofs";
const buttons = {admin:"Download Admin ZIP",office:"Download monthly ZIP",proofs:"Download proofs ZIP"};
const names = {admin:"Admin",office:"Accounting",proofs:"Proofs"};

export default function MonthlyDownloads({year,month}:{year:number;month:number}) {
  const [busy,setBusy]=useState<Copy|null>(null);
  const locked=useRef(false);
  const [notice,setNotice]=useState("");
  const [warning,setWarning]=useState(false);
  async function download(copy:Copy) {
    if(locked.current)return;
    locked.current=true;
    setBusy(copy);setWarning(false);setNotice("Preparing "+names[copy]+" files…");
    try {
      const response=await fetch(`/api/admin/accounting/export/${year}/${month}/accountant-package?copy=${copy}`,{cache:"no-store",redirect:"error"});
      if(copy==="proofs"&&response.status===409) {
        setWarning(true);setNotice("No proof originals available. Check the Admin file index.");return;
      }
      if(!response.ok||response.headers.get("content-type")!=="application/zip")throw Error();
      const header=(key:string)=>{
        const n=response.headers.get("x-accounting-"+key);
        if(!n||!/^\d+$/.test(n))throw Error();
        return Number(n);
      };
      const missing=header("missing-file-count");
      const problems:string[]=[];
      if(missing)problems.push(`${missing} original file record(s) unavailable or excluded.`);
      if(copy==="office"){
        if(!header("lines"))problems.push("No imported bank movements.");
        if(!header("statements"))problems.push("No bank statement PDF on record.");
        if(!header("proofs"))problems.push("No proof files included.");
      }
      const file=response.headers.get("content-disposition")?.match(/filename="([a-z0-9-]+\.zip)"/i)?.[1];
      if(!file?.startsWith(`Epoch-${names[copy]}-${year}-${String(month).padStart(2,"0")}-`))throw Error();
      const blob=await response.blob();
      if(!blob.size)throw Error();
      const message=problems.join(" ");
      setWarning(!!message);
      if(copy!=="admin"&&message&&!window.confirm(message+"\n\nCheck the Admin ZIP before sharing. Download this partial copy?")){
        setNotice(message+" Download cancelled.");return;
      }
      const link=document.createElement("a");
      link.href=URL.createObjectURL(blob);link.download=file;
      document.body.appendChild(link);link.click();link.remove();
      window.setTimeout(()=>URL.revokeObjectURL(link.href),60000);
      setNotice((message?message+" ":"")+"Download requested. No email sent.");
    }catch{
      setWarning(true);setNotice("Download unavailable. Check your session, the selected month and access to the original files.");
    }finally{locked.current=false;setBusy(null);}
  }
  const button=(copy:Copy)=><button type="button" disabled={busy!==null}
    className={actionButtonClass(copy==="proofs"?"secondary":"review")} onClick={()=>void download(copy)}>
    <Download aria-hidden="true" className="h-4 w-4"/>{busy===copy?"Preparing…":buttons[copy]}
  </button>;
  return <div className="border-b p-5" aria-busy={busy!==null}>
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-xl border bg-slate-50 p-4">
        <h3 className="font-semibold text-slate-900">Epoch Admin · Internal only</h3>
        <p className="my-3 text-sm text-slate-700">Review customers, suppliers, individual entries, bank exceptions and missing originals.</p>
        {button("admin")}
      </div>
      <div className="rounded-xl border p-4">
        <h3 className="font-semibold text-slate-900">Accounting office</h3>
        <p className="my-3 text-sm text-slate-700">Bank movements, statements, expenses, income and proof documents. The monthly ZIP already includes the proofs.</p>
        <div className="flex flex-wrap gap-2">{button("office")}{button("proofs")}</div>
      </div>
    </div>
    <p className="mt-3 text-sm text-slate-600">Review the unchanged originals before sharing. For a separate proof delivery, match the proof version in both filenames. Downloads do not send email or close the month.</p>
    <p className={warning?"mt-2 text-sm font-semibold text-amber-900":"mt-2 text-sm text-slate-700"} role="status">{notice}</p>
  </div>;
}
