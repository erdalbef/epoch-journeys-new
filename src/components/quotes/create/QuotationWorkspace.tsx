"use client";

import { useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, BedDouble, BriefcaseBusiness, ClipboardCheck, Coins, FileText, ShieldCheck, Sparkles, Users } from "lucide-react";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { stages, type Issue, type Stage } from "@/lib/quotes/quotationReview";

const labels={group:"Tour & group",prepare:"Epoch AI",hotels:"Hotels",services:"Services",offer:"Agency offer",review:"Review & save"};
const icons={group:Users,prepare:Sparkles,hotels:BedDouble,services:BriefcaseBusiness,offer:FileText,review:ClipboardCheck};
type Props={
  guided:boolean; editing:boolean; tour:string; paying:number; free:number;
  cost:string; net:string; issues:Issue[]; panels:Record<Stage,ReactNode>;
};

export default function QuotationWorkspace({guided,editing,tour,paying,free,cost,net,issues,panels}:Props){
  const [page,setPage]=useState<Stage|"all">(guided?"group":"all");
  const nav=useRef<HTMLElement>(null);
  const active=page==="all"?-1:stages.indexOf(page);
  const validCount=Number.isInteger(paying)&&paying>0;
  const needsCost=issues.length>0||!validCount;
  function open(stage:Stage|"all"){
    setPage(stage);
    requestAnimationFrame(()=>{
      nav.current?.focus({preventScroll:true});
      nav.current?.scrollIntoView({block:"start"});
    });
  }
  const review=<div className={"rounded-xl border p-4 text-sm "+(issues.length?"border-amber-300 bg-amber-50 text-amber-950":"border-blue-200 bg-blue-50 text-blue-950")}>
    <h2 className="font-bold">{issues.length?issues.length+" checks before issuing the quotation":"Review the full itinerary and supplier terms"}</h2>
    <p className="mt-1">Draft only. Check all inclusions, optional extras and supplier confirmations. Saving this draft sends nothing.</p>
    {issues.length>0&&<ul className="mt-3 divide-y divide-amber-200">
      {issues.map(({stage,message},i)=><li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span className="min-w-0 flex-1 basis-60 break-words">{message}</span>
        {stage!=="review"&&<button type="button" className="inline-flex items-center gap-1 font-semibold text-blue-900 underline underline-offset-4" onClick={()=>open(stage)}>
          {labels[stage]} <ArrowRight size={14} aria-hidden/></button>}
      </li>)}
    </ul>}
  </div>;
  return <div className="space-y-5">
    {!editing&&<>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Internal quotation figures">
        {([
          [Users,"Paying pilgrims",validCount?String(paying):"Check count","bg-sky-100 text-sky-800"],
          [BriefcaseBusiness,"Complimentary",validCount?String(free):"Pending","bg-violet-100 text-violet-800"],
          [Coins,"Cost per payer",needsCost?"Check costs":cost,"bg-teal-100 text-teal-800"],
          [FileText,"Double/Twin NET",needsCost?"Under review":net,"bg-orange-100 text-orange-800"]
        ] as const).map(([Icon,label,value,tone])=><div key={label} className="flex min-w-0 flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <span className={"rounded-xl p-2.5 "+tone}><Icon aria-hidden size={21}/></span>
          <div className="min-w-0"><p className="text-xs text-slate-600">{label}</p><p className="break-words text-lg font-bold text-blue-950">{value}</p></div>
        </div>)}
      </div>
      <nav ref={nav} tabIndex={-1} aria-label="Quotation sections" className="scroll-mt-24 space-y-3 rounded-xl bg-white p-3 shadow-sm outline-offset-4">
        <div className="flex flex-wrap items-center justify-between gap-2 px-2 text-sm">
          <strong className="min-w-0 break-words text-blue-950">{tour||"Select a pilgrimage"} {validCount&&" · "+(paying+free)+" pilgrims"}</strong>
          <button type="button" className="font-semibold text-blue-800 underline underline-offset-4" onClick={()=>open(page==="all"?"group":"all")}>
            {page==="all"?"Use guided view":"Show full form"}</button>
        </div>
        <div className="flex flex-wrap gap-1">
          {stages.map(stage=>{
            const Icon=icons[stage];
            return <button key={stage} type="button" aria-current={page===stage?"step":undefined}
              onClick={()=>open(stage)} className={"inline-flex min-h-11 flex-auto items-center justify-center gap-2 rounded-lg px-2 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 "+(page===stage?"bg-blue-700 text-white":"text-slate-700 hover:bg-blue-50")}>
              <Icon size={17} aria-hidden/>{labels[stage]}</button>;
          })}
        </div>
        {page!=="review"&&issues.length>0&&<button type="button" className="flex w-full items-center justify-between gap-3 rounded-lg bg-amber-50 px-3 py-2 text-left text-sm text-amber-950 hover:bg-amber-100" onClick={()=>open("review")}>
          <span><strong>{issues.length} to review</strong> · {issues[0].message}</span><ArrowRight size={16} aria-hidden/></button>}
      </nav>
    </>}
    {/* Keep controls mounted so navigating does not discard unsaved work or a CRM response. */}
    {stages.map(stage=><div key={stage} hidden={!editing&&page!=="all"&&page!==stage}>
      <div className="space-y-6">
        {stage==="review"&&!editing&&review}
        {stage==="offer"&&!editing&&needsCost&&<p className="rounded-lg bg-amber-50 p-4 text-sm font-medium text-amber-950">
          Provisional figures. Resolve the open checks before using these amounts in an agency offer.</p>}
        {panels[stage]}
      </div>
    </div>)}
    {!editing&&active>=0&&<div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 py-4">
      {active>0?<button type="button" className={actionButtonClass("secondary")} onClick={()=>open(stages[active-1])}><ArrowLeft size={16} aria-hidden/>{labels[stages[active-1]]}</button>:<span/>}
      <span className="flex items-center gap-2 text-xs text-slate-600"><ShieldCheck size={16} aria-hidden/>Admin draft · {active+1} of {stages.length}</span>
      {active+1<stages.length&&<button type="button" className={actionButtonClass("review")} onClick={()=>open(stages[active+1])}>
        Continue to {labels[stages[active+1]]}<ArrowRight size={16} aria-hidden/></button>}
    </div>}
  </div>;
}
