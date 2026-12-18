"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useState } from "react";
import { approveHotelDinnerChoices, dinnerRoomLabels, dinnerRoomTypes, suggestHotelDinnerChoices, type HotelDinnerChoices } from "@/lib/epoch-ai/hotelDinnerChoices";
import { readHotelOfferResponse, type HotelOfferTerms } from "@/lib/epoch-ai/receivedHotelOffer";

type Props = {
  rate: {currency: string; unit: string; revision: string};
  saved?: HotelDinnerChoices;
  terms: HotelOfferTerms;
  url: string;
  onSaved: () => Promise<void>;
};

export default function HotelOfferDinnerChoices({rate, saved, terms, url, onSaved}: Props) {
  const [initial] = useState(() => saved ?? suggestHotelDinnerChoices(terms, rate.currency, rate.unit));
  const [roomRates, setRoomRates] = useState(initial.roomRates);
  const [choices, setChoices] = useState(() => [0, 1].map(index => initial.choices[index] ?? {label: "", amount: ""}));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    const parsed = approveHotelDinnerChoices.safeParse({
      confirmation: "APPROVE_HOTEL_DINNER_CHOICES",
      revision: rate.revision,
      dinnerChoices: {roomRates, choices: choices.filter(choice => choice.label.trim() || choice.amount)},
    });
    if (!parsed.success) {
      setError("Enter distinct option names and valid prices. Leave unused fields blank.");
      return;
    }
    if (!window.confirm("Save these prices as reviewed hotel dinner choices, charged per person per dinner?")) return;
    setError("");
    setSaving(true);
    try {
      const response = await fetch(url, {
        method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(parsed.data),
      });
      const result = await readHotelOfferResponse<{savedDinnerChoices?: boolean}>(response, "Could not save the dinner choices.");
      if (!result.savedDinnerChoices) throw new Error("Could not confirm the dinner choices were saved.");
      await onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save the dinner choices.");
    } finally {
      setSaving(false);
    }
  }

  const inputClass = "mt-1 block w-full rounded border bg-white p-2";
  return (
    <details className="rounded border border-blue-200 p-3">
      <summary className="cursor-pointer font-semibold text-[#001F3F]">Hotel dinner choices</summary>
      <fieldset disabled={saving} className="mt-3 space-y-3">
        <p className="text-sm text-slate-700">Check each option against the original offer. Enter the {rate.currency} price per person per dinner. The quote applies the chosen dinner to each night of this stay.</p>
        {choices.map((choice, index) => (
          <div key={index} className="grid gap-2 sm:grid-cols-2">
            <label>Option {index + 1} name<input className={inputClass} value={choice.label} maxLength={70}
              onChange={event => setChoices(current => current.map((entry, position) =>
                position === index ? {...entry, label: event.target.value} : entry))} /></label>
            <label>Option {index + 1} price per person<input className={inputClass} inputMode="decimal" value={choice.amount}
              onChange={event => setChoices(current => current.map((entry, position) =>
                position === index ? {...entry, amount: event.target.value} : entry))} /></label>
          </div>
        ))}
        <div>
          <p className="font-semibold">Room prices when dinner is booked</p>
          <p className="text-sm text-slate-700">Enter the supplier's {rate.currency} room prices before the dinner charge, {rate.unit === "PER_ROOM_PER_NIGHT" ? "per room per night" : "per person per night"}. Blank prices use the approved B&amp;B room rate.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {dinnerRoomTypes.map(type => (
              <label key={type}>{dinnerRoomLabels[type]} with dinner<input className={inputClass} inputMode="decimal" value={roomRates[type]}
                onChange={event => setRoomRates(current => ({...current, [type]: event.target.value}))} /></label>
            ))}
          </div>
        </div>
        {error && <p role="alert" className="text-red-800">{error}</p>}
        <button type="button" className={actionButtonClass("confirm")}
          onClick={() => void save()}>{saving ? "Saving…" : "Approve and save dinner choices"}</button>
      </fieldset>
    </details>
  );
}
