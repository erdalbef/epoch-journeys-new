"use client";
import { useState } from "react";
import { buildImportPreview, type Preview } from "@/lib/epoch-ai/finance/importPreview";

const fmt = (n:number) => (n / 1024 / 1024).toFixed(2) + " MiB";
export default function ImportPreviewClient(){
  const [files,setFiles]=useState<File[]>([]), [entity,setEntity]=useState(""), [result,setResult]=useState<Preview|null>(null), [busy,setBusy]=useState(false), [progress,setProgress]=useState(""), [error,setError]=useState("");
  async function scan(){setBusy(true);setResult(null);setError("");try{setResult(await buildImportPreview(files,setProgress));}catch(e){setError(e instanceof Error?e.message:"Unable to inspect selection.");}finally{setBusy(false);setProgress("");}}
  function download(){if(!result)return;const data={version:1,entityLabel:entity.trim(),createdAt:new Date().toISOString(),scope:"browser-local preview only; no existing-record check or financial posting",...result};const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="epoch-finance-import-preview.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const ready=result?.rows.filter(r=>r.status==="ready").length??0, dup=result?.rows.filter(r=>r.status==="duplicate").length??0;
  return <section className="space-y-4">
    <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950"><strong>Preview only.</strong> Files are read locally in this browser. Nothing is uploaded, stored in Epoch, sent to AI, or posted to a ledger. Duplicate detection compares exact file contents within this selection only; it does not check existing CRM or accounting records. Classification is a filename hint, not a verified invoice type.</div>
    <div className="rounded-xl border p-4 space-y-3">
      <label className="block text-sm font-medium">Legal entity label (for this preview only)<input disabled={busy} className="mt-1 block w-full rounded-md border p-2" value={entity} onChange={e=>{setEntity(e.target.value);setResult(null);}} placeholder="Epoch Journeys OOD — Bulgaria" /></label>
      <label className="block text-sm font-medium">Select ZIP archives and/or individual documents<input disabled={busy} className="mt-1 block w-full rounded-md border p-2" type="file" multiple accept=".zip,.pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.txt,.csv" onChange={e=>{setFiles(Array.from(e.target.files??[]));setResult(null);setError("");}}/></label>
      <p className="text-sm text-slate-600">{files.length} files selected · {fmt(files.reduce((s,f)=>s+f.size,0))}. Select all ZIP parts together, plus the latest Excel register if needed. Limits: 128 MiB selected, 500 documents, 20 MiB per document; no nested ZIPs.</p>
      <button type="button" className="rounded-xl bg-[#8B0000] px-4 py-2 text-sm font-medium text-white disabled:opacity-50" disabled={busy||!files.length||!entity.trim()} onClick={scan}>{busy?"Inspecting…":"Analyze document batch (preview)"}</button>
      {busy&&<p role="status" className="break-all text-sm">{progress}</p>}{error&&<p role="alert" className="text-red-700">{error}</p>}
    </div>
    {result&&<div className="space-y-4 rounded-xl border p-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[["Files inspected",result.rows.length],["Unique ready files",ready],["Exact duplicates",dup],["Skipped / errors",result.rows.length-ready-dup+result.errors.length]].map(([label,value])=><div key={label} className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-600">{label}</p><p className="text-xl font-semibold">{value}</p></div>)}</div>
      {result.errors.length>0&&<div role="alert" className="rounded-md bg-amber-50 p-3 text-sm"><strong>Incomplete preview — review errors before proceeding.</strong><ul className="list-disc pl-5">{result.errors.map((e,i)=><li key={i} className="break-all">{e}</li>)}</ul></div>}
      <button type="button" onClick={download} className="rounded-xl border px-4 py-2 text-sm font-medium">Download preview manifest (JSON)</button>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b bg-slate-50"><th className="p-2">Source / document</th><th className="p-2">Proof code</th><th className="p-2">File hint</th><th className="p-2">Size</th><th className="p-2">Review status</th></tr></thead><tbody>{result.rows.map((r,i)=><tr key={i} className="border-b align-top"><td className="max-w-sm break-all p-2"><div>{r.path}</div><div className="text-xs text-slate-500">{r.source}</div></td><td className="p-2">{r.proofCode||"—"}</td><td className="p-2">{r.kind}</td><td className="whitespace-nowrap p-2">{fmt(r.bytes)}</td><td className="max-w-xs break-all p-2">{r.status==="ready"?"Ready for further review":r.status==="duplicate"?"Exact duplicate in batch":r.status}{r.duplicateOf&&<div className="text-xs text-slate-500">{r.duplicateOf}</div>}</td></tr>)}</tbody></table></div>
    </div>}
  </section>;
}
