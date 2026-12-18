"use client";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useEffect,useMemo,useState } from "react";
import { balkanStays, contactEmail, inquiry, type HotelContact, type Stay } from "@/lib/epoch-ai/hotelProcurement";
import type { inquiryDeliveryHistory } from "@/lib/epoch-ai/hotelInquiryDeliveryHistory";
type H=Pick<HotelContact, "id" | "name" | "city" | "email" | "contacts">;
type Entry={id:string;recipient:string;subject:string;status:string;createdAt:string;approvedAt:string|null;delivery?:ReturnType<typeof inquiryDeliveryHistory>;supplier:{name:string}};
export default function HotelInquiryHistoryPanel({tourId,hotels}:{tourId:string;hotels:H[]}){
 const [stayIndex,setStayIndex]=useState(0);const [supplierId,setSupplierId]=useState("");const [recipient,setRecipient]=useState("");const [subject,setSubject]=useState("");const [body,setBody]=useState("");const [rows,setRows]=useState<Entry[]>([]);const [message,setMessage]=useState("");const [busy,setBusy]=useState(false);
 const stay:Stay=balkanStays[stayIndex];const hotel=hotels.find(h=>h.id===supplierId);
 const matches=useMemo(()=>hotels.filter(h=>h.city?.toLowerCase().includes(stay.city.toLowerCase())||h.name.toLowerCase().includes(stay.city.toLowerCase())),[hotels,stay.city]);
 async function reload(){try{const r=await fetch(`/api/admin/epoch-ai/hotel-inquiries?tourId=${encodeURIComponent(tourId)}&delivery=history`,{cache:"no-store"});const d=await r.json();if(r.ok)setRows(d.entries||[]);else setMessage(d.error||"Could not load inquiry history.");}catch{setMessage("Could not load inquiry history.");}}
 useEffect(()=>{void reload();},[tourId]);
 function selectHotel(id:string){setSupplierId(id);const h=hotels.find(v=>v.id===id);setRecipient(h?contactEmail(h):"");const x=inquiry(stay,h?.name||"");setSubject(x.subject);setBody(x.body);setMessage("");}
 function selectStay(n:number){setStayIndex(n);setSupplierId("");setRecipient("");const x=inquiry(balkanStays[n],"");setSubject(x.subject);setBody(x.body);}
 async function save(){if(!hotel){setMessage("Select a hotel already registered in CRM.");return;}if(!window.confirm(`Save inquiry DRAFT for ${hotel.name}? This does not approve or send it.`))return;setBusy(true);try{const r=await fetch("/api/admin/epoch-ai/hotel-inquiries",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({tourId,supplierId,stay,recipient,subject,body})});const d=await r.json();if(!r.ok)throw Error(d.error||"Save failed");setMessage("Draft saved. Not approved or sent.");await reload();}catch(e){setMessage(e instanceof Error?e.message:"Save failed");}finally{setBusy(false);}}
 async function approve(row:Entry){if(!window.confirm(`Approve frozen inquiry to ${row.recipient}?\n\n${row.subject}\n\nApproval does NOT send email.`))return;setBusy(true);try{const r=await fetch(`/api/admin/epoch-ai/hotel-inquiries/${row.id}/approve`,{method:"POST"});const d=await r.json();if(!r.ok)throw Error(d.error||"Approval failed");setMessage("Inquiry approved and frozen.");await reload();}catch(e){setMessage(e instanceof Error?e.message:"Approval failed");}finally{setBusy(false);}}
 return <div className="space-y-5"><section className="space-y-3 rounded-xl border bg-white p-5"><h2 className="font-bold">Prepare a persistent inquiry draft</h2><label className="block text-sm">Hotel stay<select className="mt-1 w-full rounded border p-2" value={stayIndex} onChange={e=>selectStay(Number(e.target.value))}>{balkanStays.map((s,i)=><option value={i} key={s.city}>{s.city} · {s.checkIn} – {s.checkOut}</option>)}</select></label><label className="block text-sm">Registered hotel<select className="mt-1 w-full rounded border p-2" value={supplierId} onChange={e=>selectHotel(e.target.value)}><option value="">Select an existing CRM hotel</option>{(matches.length?matches:hotels).map(h=><option value={h.id} key={h.id}>{h.name}{h.city?` (${h.city})`:""}</option>)}</select></label><label className="block text-sm">Recipient email<input className="mt-1 w-full rounded border p-2" value={recipient} onChange={e=>setRecipient(e.target.value)}/></label><label className="block text-sm">Email subject<input className="mt-1 w-full rounded border p-2" value={subject} onChange={e=>setSubject(e.target.value)}/></label><label className="block text-sm">Approved hotel inquiry email<textarea rows={19} className="mt-1 w-full rounded border p-2 text-xs" value={body} onChange={e=>setBody(e.target.value)}/></label><button type="button" disabled={busy||!supplierId} onClick={()=>void save()} className={actionButtonClass("confirm")}>Save inquiry as DRAFT (no send)</button></section><section className="space-y-3 rounded-xl border bg-white p-5"><h2 className="font-bold">Saved inquiry history</h2>{rows.length === 0 ? <p className="text-sm text-slate-500">No saved inquiries yet.</p> : rows.map(row => (
   <div className="space-y-1 border-b py-2 text-sm" key={row.id}>
     <p><strong>{row.supplier.name}</strong> · {row.status} · {row.recipient}</p>
     <p className="text-slate-500">{row.subject}</p>
     {row.delivery?.attempts.map((attempt, index) => (
       <div key={index}>
         <p className={attempt.delivered ? "font-semibold text-green-800" : attempt.requiresInvestigation ? "font-semibold text-amber-800" : "text-slate-700"}>
           {attempt.delivered ? "Delivered (Resend reported)" : attempt.label}
         </p>
         {attempt.deliveredAt && <p className="text-xs text-slate-600">
           {new Date(attempt.deliveredAt).toLocaleString("en-GB", {dateStyle: "medium", timeStyle: "short", timeZone: "UTC"})} UTC
         </p>}
         {attempt.providerMessageId && <p className="break-all text-xs text-slate-600">Resend email ID {attempt.providerMessageId}</p>}
       </div>
     ))}
     {row.delivery?.otherVersionAttempt && <p className="text-slate-600">A send attempt is recorded for another inquiry version of this stay.</p>}
     {row.delivery && !row.delivery.attempts.length && !row.delivery.otherVersionAttempt && row.status === "APPROVED" &&
       <p className="text-slate-600">No supplier send recorded for this inquiry.</p>}
     {row.status === "DRAFT" && (
       <button type="button" disabled={busy} onClick={() => void approve(row)} className={actionButtonClass("confirm") + " mt-2"}>
         Approve frozen draft (no send)
       </button>
     )}
   </div>
 ))}</section><p role="status" className="text-sm text-slate-700">{message}</p></div>;
}
