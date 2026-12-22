"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { hotelCrmEntryKey, parseHotelCrmEntries, type HotelCrmEntry } from "@/lib/epoch-ai/hotelCrmProfile";
import { fieldPresent, missingFields } from "@/lib/epoch-ai/hotelContactReview";
import { safePublicUrl } from "@/lib/epoch-ai/hotelWebResearch";
import type { HotelContact } from "@/lib/epoch-ai/hotelProcurement";
import HotelCrmDraftEntries from "./HotelCrmDraftEntries";

type Suggestion = {value: string; sourceUrl: string};
type Props = {
  hotel: HotelContact;
  entries: HotelCrmEntry[];
  email: Suggestion;
  phone: Suggestion;
  loading: boolean;
  disabled: boolean;
  onResearch: () => void;
  onInquiry?: () => void;
  error?: string;
  partial: boolean;
};

export default function HotelContactReview({hotel, entries, email, phone, loading, disabled, onResearch, onInquiry, error, partial}: Props) {
  const router = useRouter();
  const [edits, setEdits] = useState<Partial<Record<"email" | "phone", Suggestion>>>({});
  const [included, setIncluded] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [submitted, setSubmitted] = useState<HotelCrmEntry[]>([]);
  const extra = missingFields(hotel, entries).filter(item => item.kind !== "email" && item.kind !== "phone");
  const keys = ["email","phone"] as const;
  const empty = keys.filter(kind => !hotel[kind]?.trim());
  const inputs = empty.map(kind => {
    const fallback = entries.find(entry => entry.kind === kind);
    const suggestion = kind === "email" ? email : phone;
    return {...(edits[kind] ?? (suggestion.value ? suggestion : fallback ?? suggestion)), kind};
  });
  const selected = [
    ...inputs.filter(item => item.value.trim()),
    ...extra.filter(entry => included.includes(hotelCrmEntryKey(entry))),
  ];
  const verified = submitted.filter(item => fieldPresent(hotel, item)).length;
  const supplierUrl = "/admin/suppliers/" + encodeURIComponent(hotel.id);

  async function save() {
    if (saving || loading || !selected.length) return;
    setProblem("");
    try {
      const reviewed = parseHotelCrmEntries(selected);
      const lines = reviewed.map(item => item.kind + " — " + item.value).join("\n");
      if (!window.confirm(`Save to Supplier CRM?\n${hotel.name} · ${hotel.city ?? ""} · ${hotel.country ?? ""}\n\n${lines}\n\nConfirm you checked this property and the sources. Existing fields are protected.`)) return;
      setSaving(true);
      const response = await fetch(`/api/admin/suppliers/${encodeURIComponent(hotel.id)}/hotel-research`, {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({approved:true, entries:reviewed}),
      });
      const result = await response.json();
      if (!response.ok || !Number.isInteger(result.saved)) throw Error(result.error || "Save unconfirmed. Check the supplier record.");
      setSubmitted(reviewed);
      setIncluded([]);
      router.refresh();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Save unconfirmed. Check the supplier record.");
    } finally { setSaving(false); }
  }

  return <section id="epoch-crm-review" className="space-y-3 rounded-xl border border-blue-200 bg-white p-4 text-sm" aria-label="Review supplier contact details">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold text-[#001F3F]">{hotel.name} · {hotel.city} · {hotel.country}</h3>
      <Link className="text-blue-800 underline" href={supplierUrl} target="_blank" rel="noopener noreferrer">Open Supplier CRM</Link>
    </div>
    <p className="break-words">Saved email · {hotel.email || "Missing"} &nbsp; | &nbsp; Saved phone · {hotel.phone || "Missing"}</p>
    {(hotel.website || hotel.address || hotel.postalCode) && <p className="break-words text-slate-600">{[hotel.website,hotel.address,hotel.postalCode].filter(Boolean).join(" · ")}</p>}
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={loading || saving || disabled} onClick={onResearch} className={actionButtonClass("review")}>{loading ? "Searching…" : "Find missing details"}</button>
      <span className="text-xs text-slate-600">{disabled ? "Check the hotel city and country first." : "Public web search · charges may apply"}</span>
      <Link href={supplierUrl + "/edit"} target="_blank" rel="noopener noreferrer" className="text-blue-800 underline">Correct existing details in CRM</Link>
    </div>
    {error && <p role="alert" className="text-amber-900">{error}</p>}
    {partial && <p className="text-amber-900">Some public sources were unavailable.</p>}
    {submitted.length > 0 && (verified === submitted.length
      ? <p role="status" className="font-semibold text-green-800">Confirmed in Supplier CRM · {verified} of {submitted.length} details</p>
      : <p role="status" className="text-amber-900">Confirmed in CRM · {verified} of {submitted.length}. Refresh or check the supplier record before retrying. Existing values are preserved.</p>)}
    <fieldset disabled={saving || loading} className="space-y-3">
      {(empty.length > 0 || extra.length > 0) && <legend className="font-semibold">Proposed details · review before saving</legend>}
      {inputs.map(({kind,value,sourceUrl}) => {
        const source = safePublicUrl(sourceUrl);
        const change = (patch:Partial<Suggestion>) => {
          setProblem("");
          setEdits(prev => ({...prev,[kind]:{value,sourceUrl,...patch}}));
        };
        return <div key={kind} className="grid items-end gap-2 md:grid-cols-[1fr_1fr_auto]">
          <label>{kind === "email" ? "Supplier email" : "Supplier phone"}
            <input type={kind === "email" ? "email" : "tel"} className="mt-1 w-full rounded border p-2" value={value} onChange={e=>change({value:e.target.value})} />
          </label>
          <label>Public source for {kind}
            <input type="url" placeholder="https://" className="mt-1 w-full rounded border p-2" value={sourceUrl} onChange={e=>change({sourceUrl:e.target.value})} />
          </label>
          {source && <a href={source} target="_blank" rel="noopener noreferrer" className="pb-2 text-blue-800 underline">Check source</a>}
        </div>;
      })}
      {extra.length > 0 && <details>
        <summary className="cursor-pointer font-semibold">Additional CRM details ({extra.length}) · {included.filter(k=>extra.some(e=>hotelCrmEntryKey(e)===k)).length} selected</summary>
        <HotelCrmDraftEntries entries={extra} excluded={extra.map(hotelCrmEntryKey).filter(k=>!included.includes(k))}
          onToggle={key=>setIncluded(prev=>prev.includes(key)?prev.filter(k=>k!==key):[...prev,key])} />
      </details>}
      {problem && <p role="alert" className="text-red-800">{problem}</p>}
      {(empty.length > 0 || extra.length > 0) && <button type="button" disabled={!selected.length || saving || loading} onClick={()=>void save()} className={actionButtonClass("confirm")}>{saving?"Saving…":"Approve & save to Supplier CRM"}</button>}
    </fieldset>
    {onInquiry && <button type="button" className={actionButtonClass("review")} disabled={saving} onClick={onInquiry}>Prepare inquiry</button>}
  </section>;
}
