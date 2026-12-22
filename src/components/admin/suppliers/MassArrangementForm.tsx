"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useState } from "react";
import type { Profile } from "@/lib/epoch-ai/churchReview";
import { useRouter } from "next/navigation";

type Option = { id: string; label: string };

export default function MassArrangementForm({
  suppliers,
  tours,
  bookings,
  initialSupplierId,
}: {
  suppliers: (Option & {city:string;country:string;address:string;profile:Profile})[];
  tours: Option[];
  bookings: Option[];
  initialSupplierId?: string;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const initial=suppliers.find(s=>s.id===initialSupplierId);
  const [form, setForm] = useState({
    supplierId: initialSupplierId || "",
    tourId: "",
    bookingId: "",
    churchName: initial?.label??"",
    venueKind:"church",affiliationReviewed:false,priestApproval:"",churchApproval:"",
    shrineName: "",
    country: initial?.country??"",
    city: initial?.city??"",
    address: initial?.address??"",
    massDate: "",
    massTime: "",
    language: "English",
    celebrantName: "",
    sacristyContactName: "",
    sacristyContactEmail: "",
    sacristyContactPhone: "",
    groupSize: "",
    status: "PENDING",
    confirmationReference: "",
    donationAmount: "",
    currency: "EUR",
    paymentStatus: "NOT_REQUIRED",
    busAccessNotes: "",
    accessibilityNotes: "",
    liturgicalNotes: "",
    vestmentNotes: "",
    specialRequirements: "",
    internalNotes: "",
  });

  const current=suppliers.find(s=>s.id===form.supplierId);
  function changeVenue(id:string,venueKind:string){
    const c=suppliers.find(s=>s.id===id);
    setForm(f=>({...f,venueKind,supplierId:id,churchName:c?.label??"",city:c?.city??"",country:c?.country??"",address:c?.address??"",
      affiliationReviewed:false,priestApproval:"",churchApproval:"",status:"PENDING",confirmationReference:"",shrineName:"",
      sacristyContactName:"",sacristyContactEmail:"",sacristyContactPhone:"",liturgicalNotes:"",busAccessNotes:"",accessibilityNotes:"",
      vestmentNotes:"",donationAmount:"",paymentStatus:"NOT_REQUIRED",internalNotes:"",specialRequirements:"",massTime:""}));
  }
  const input = "mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#001F3F]/40";
  const update = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setSaving(true); setError("");
    try {
      const response = await fetch("/api/admin/mass-arrangements", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, reviewedSource:current?.profile.source,reviewedDate:current?.profile.date, groupSize: form.groupSize ? Number(form.groupSize) : null, donationAmount: form.donationAmount ? Number(form.donationAmount) : null }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not create Mass arrangement.");
      router.push("/admin/mass-arrangements"); router.refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not create Mass arrangement."); }
    finally { setSaving(false); }
  }

  return <form onSubmit={submit} className="space-y-6">
    {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold text-slate-950">Church & Mass details</h2>
      <div className="my-3 space-y-2 rounded-lg bg-blue-50 p-3 text-sm">
        <p>Changing venue clears location, service, payment and confirmation details. Saving records the status internally. No request is sent.</p>
        <label>Mass venue<select className={input} value={form.venueKind} onChange={e=>changeVenue("",e.target.value)}>
          <option value="church">Catholic church, shrine or chapel</option><option value="hotel">Hotel meeting room exception</option>
        </select></label>
        {form.venueKind==="hotel"?<>
          <label>Priest approval reference<input value={form.priestApproval} className={input} onChange={e=>update("priestApproval",e.target.value)}/></label>
          <label>Church authority approval reference<input value={form.churchApproval} className={input} onChange={e=>update("churchApproval",e.target.value)}/></label>
        </>:current?.profile.affiliation==="Catholic"?<>
          <p className="break-all">Catholic affiliation · {current.profile.date} · {current.profile.source}</p>
          <label><input type="checkbox" checked={form.affiliationReviewed} onChange={e=>setForm({...form,affiliationReviewed:e.target.checked})}/> I reviewed the source for this exact Catholic venue.</label>
        </>:<p>Verify Catholic affiliation in Church CRM before recording a request. Other denominations are for heritage visits only.</p>}
      </div>
      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <label className="text-sm font-medium">Church / shrine supplier<select className={input} disabled={form.venueKind==="hotel"} value={form.supplierId} onChange={(e)=>changeVenue(e.target.value,"church")}><option value="">Not linked</option>{suppliers.map((x)=><option key={x.id} value={x.id}>{x.label} · {x.city} {x.country} · {x.profile.affiliation}</option>)}</select></label>
        <label className="text-sm font-medium xl:col-span-2">{form.venueKind==="hotel"?"Hotel meeting room name":"Venue name"} *<input readOnly={Boolean(current)} required className={input} value={form.churchName} onChange={(e)=>update("churchName",e.target.value)}/></label>
        <label className="text-sm font-medium">Shrine / chapel<input className={input} value={form.shrineName} onChange={(e)=>update("shrineName",e.target.value)}/></label>
        <label className="text-sm font-medium">Country<input className={input} value={form.country} onChange={(e)=>update("country",e.target.value)}/></label>
        <label className="text-sm font-medium">City<input className={input} value={form.city} onChange={(e)=>update("city",e.target.value)}/></label>
        <label className="text-sm font-medium md:col-span-2">Address<input className={input} value={form.address} onChange={(e)=>update("address",e.target.value)}/></label>
        <label className="text-sm font-medium">Mass date<input type="date" className={input} value={form.massDate} onChange={(e)=>update("massDate",e.target.value)}/></label>
        <label className="text-sm font-medium">Mass time<input type="time" className={input} value={form.massTime} onChange={(e)=>update("massTime",e.target.value)}/></label>
        <label className="text-sm font-medium">Language<input className={input} value={form.language} onChange={(e)=>update("language",e.target.value)}/></label>
        <label className="text-sm font-medium">Celebrant<input className={input} value={form.celebrantName} onChange={(e)=>update("celebrantName",e.target.value)}/></label>
      </div>
    </section>

    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold text-slate-950">Operational linkage & confirmation</h2>
      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <label className="text-sm font-medium">Tour<select className={input} value={form.tourId} onChange={(e)=>update("tourId",e.target.value)}><option value="">Not linked</option>{tours.map((x)=><option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
        <label className="text-sm font-medium">Booking<select className={input} value={form.bookingId} onChange={(e)=>update("bookingId",e.target.value)}><option value="">Not linked</option>{bookings.map((x)=><option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
        <label className="text-sm font-medium">Group size<input type="number" className={input} value={form.groupSize} onChange={(e)=>update("groupSize",e.target.value)}/></label>
        <label className="text-sm font-medium">Status<select className={input} value={form.status} onChange={(e)=>update("status",e.target.value)}>{["REQUESTED","PENDING","CONFIRMED","DECLINED","CANCELLED"].map((x)=><option key={x}>{x}</option>)}</select></label>
        <label className="text-sm font-medium">Confirmation reference<input className={input} value={form.confirmationReference} onChange={(e)=>update("confirmationReference",e.target.value)}/></label>
        <label className="text-sm font-medium">Donation / fee<input type="number" step="0.01" className={input} value={form.donationAmount} onChange={(e)=>update("donationAmount",e.target.value)}/></label>
        <label className="text-sm font-medium">Currency<input className={input} value={form.currency} onChange={(e)=>update("currency",e.target.value.toUpperCase())}/></label>
        <label className="text-sm font-medium">Payment status<select className={input} value={form.paymentStatus} onChange={(e)=>update("paymentStatus",e.target.value)}>{["NOT_REQUIRED","PENDING","PAID"].map((x)=><option key={x}>{x}</option>)}</select></label>
      </div>
    </section>

    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-bold text-slate-950">Sacristy contact & pilgrimage notes</h2>
      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <label className="text-sm font-medium">Contact name<input className={input} value={form.sacristyContactName} onChange={(e)=>update("sacristyContactName",e.target.value)}/></label>
        <label className="text-sm font-medium">Contact email<input className={input} value={form.sacristyContactEmail} onChange={(e)=>update("sacristyContactEmail",e.target.value)}/></label>
        <label className="text-sm font-medium">Contact phone<input className={input} value={form.sacristyContactPhone} onChange={(e)=>update("sacristyContactPhone",e.target.value)}/></label>
        {[
          ["busAccessNotes","Bus access / parking"],
          ["accessibilityNotes","Accessibility"],
          ["liturgicalNotes","Liturgical notes"],
          ["vestmentNotes","Vestments"],
          ["specialRequirements","Special requirements"],
          ["internalNotes","Internal notes"],
        ].map(([key,label])=><label key={key} className="text-sm font-medium">{label}<textarea className={`${input} min-h-24`} value={String(form[key as keyof typeof form])} onChange={(e)=>update(key as keyof typeof form,e.target.value)}/></label>)}
      </div>
    </section>

    <div className="flex justify-end"><button disabled={saving} className={actionButtonClass("confirm")}>{saving ? "Saving..." : "Create Mass Arrangement"}</button></div>
  </form>;
}
