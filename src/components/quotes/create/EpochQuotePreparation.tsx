"use client";

import StandardReview from "@/components/admin/epoch-ai/StandardReview";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { rateChecks } from "@/lib/epoch-ai/standardReview";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import {
  findUsableQuotePreparationRates,
  prepareItineraryHotelStays,
  quotePreparationDateRange,
  type QuotePreparationFerry,
  type QuotePreparationStay,
  type QuotePreparationTour,
} from "@/lib/quotes/epochQuotePreparation";
import { stableHotelIdentity } from "@/lib/epoch-ai/hotelExecutiveBrief";
import { prepareItineraryQuoteServices } from "@/lib/quotes/itineraryQuoteServices";
import { fetchQuoteBriefItinerary, type QuoteBriefItinerary } from "@/lib/quotes/briefItineraryDraft";
import { hotelQuoteExchangeLabel, type QuoteSupplierHotelResult } from "@/lib/quotes/hotelQuoteSelection";

type PendingHotelOffer = { offerId: string; supplierId: string; supplierName: string; status: string; nextStep: string };

type HotelProposal = {
  stay: QuotePreparationStay;
  rates: QuoteSupplierHotelResult[];
  selectedRateId: string;
  issue?: string;
  pendingOffers?: PendingHotelOffer[];
};

export type PreparedQuoteHotel = { stay: QuotePreparationStay; rate?: QuoteSupplierHotelResult };

type Props = {
  tour?: QuotePreparationTour;
  startDate: string;
  endDate: string;
  groupSize: number;
  invalidPayers?: boolean;
  currency: string;
  onApply: (rows: PreparedQuoteHotel[], services: ReturnType<typeof prepareItineraryQuoteServices>, warnings: string[], briefItinerary: string) => void;
};

export default function EpochQuotePreparation({tour, startDate, endDate, groupSize, currency, onApply, invalidPayers}: Props) {
  const [proposal, setProposal] = useState<{
    hotels: HotelProposal[]; ferries: QuotePreparationFerry[]; warnings: string[];
    source: "procurement" | "itinerary"; clientBrief: QuoteBriefItinerary;
  }>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function prepare() {
    if (!tour || invalidPayers || request.current) return;
    const tourId = tour.id;
    const controller = new AbortController();
    request.current = controller;
    setProposal(undefined);
    setError("");
    setLoading(true);
    try {
      const {hotels, ferries, warnings, source} = prepareItineraryHotelStays(tour, startDate, endDate);
      async function research(stay: QuotePreparationStay): Promise<HotelProposal> {
        const open = {stay, rates: [], selectedRateId: ""};
        if (!stay.checkIn || !stay.checkOut) return {...open, issue: "Hotel dates need review."};
        const params = new URLSearchParams({
          tourId, city: stay.city, startDate: stay.checkIn, endDate: stay.checkOut, pax: String(groupSize), quoteCurrency: currency,
          ...(stay.country ? {country: stay.country} : {}),
        });
        try {
          const response = await fetch(`/api/admin/quotes/supplier-hotels?${params}`, {
            cache: "no-store", signal: controller.signal,
          });
          const data = await response.json();
          if (!response.ok || !data.ok || !Array.isArray(data.hotels)) {
            return {...open, issue: "Supplier CRM lookup failed. Retry or check rates in Hotels."};
          }
          const rates: QuoteSupplierHotelResult[] = findUsableQuotePreparationRates(data.hotels, stay, currency);
          const plannedHotel = stay.hotelName;
          const preferred = plannedHotel
            ? rates.filter(rate => stableHotelIdentity(rate.supplier.name) === stableHotelIdentity(plannedHotel))
            : rates;
          return {
            stay, rates, selectedRateId: preferred.length === 1 && !preferred[0].currencyConversion && preferred[0].effectiveCost.singlePerPersonPerNight !== null
              ? preferred[0].rate.id : "",
            pendingOffers: Array.isArray(data.offerStatuses) ? (data.offerStatuses as PendingHotelOffer[])
              .filter(offer => offer.status !== "READY") : [],
            issue: rates.length ? undefined : data.hotels.some((hotel: QuoteSupplierHotelResult) =>
              hotel.rate.currency.toUpperCase() !== currency.toUpperCase() &&
              findUsableQuotePreparationRates([hotel], stay, hotel.rate.currency).length > 0)
              ? "A supplier rate covers this stay in another currency. Review it in Hotels."
              : "No usable accommodation rate covers this stay in the quote currency.",
          };
        } catch (error) {
          if (controller.signal.aborted) throw error;
          return {...open, issue: "Supplier CRM lookup failed. Retry or check rates in Hotels."};
        }
      }
      async function findHotelRates() {
        const proposals: HotelProposal[] = [];
        for (let index = 0; index < hotels.length && !controller.signal.aborted; index += 4) {
          proposals.push(...await Promise.all(hotels.slice(index, index + 4).map(research)));
        }
        return proposals;
      }
      const [proposals, clientBrief] = await Promise.all([
        findHotelRates(),
        fetchQuoteBriefItinerary(tour, controller.signal),
      ]);
      if (!controller.signal.aborted) setProposal({hotels: proposals, ferries, warnings, source, clientBrief});
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not prepare the quote.");
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  const selectedHotels: PreparedQuoteHotel[] = proposal?.hotels.map(({stay, rates, selectedRateId}) => ({
    stay, rate: rates.find(result => result.rate.id === selectedRateId),
  })) ?? [];
  const includedHotelDinners = new Set<string>();
  for (const {stay, rate} of selectedHotels) {
    if (!rate || !stay.checkIn || !stay.checkOut) continue;
    if (!rate.rate.dinnerIncluded && !/^(HB|HALF[ _-]?BOARD)$/i.test(rate.rate.mealBasis || "")) continue;
    for (let time = Date.parse(stay.checkIn); time < Date.parse(stay.checkOut); time += 86_400_000) {
      includedHotelDinners.add(new Date(time).toISOString().slice(0, 10));
    }
  }
  const servicePreview = proposal && prepareItineraryQuoteServices(
    tour?.itinerary?.trim() || tour?.overviewItinerary, startDate, endDate, proposal.ferries, includedHotelDinners,
  );
  const hasIncompleteDates = Boolean(startDate || endDate) && !quotePreparationDateRange(startDate, endDate);

  return (
    <section className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-5" aria-label="Epoch AI quotation preparation">
      <h2 className="font-semibold text-[#001F3F]">Prepare a new quote with Epoch AI</h2>
      <p className="text-sm text-slate-700">Draft the client document title, daily visits, accommodation and itinerary services. Review the draft and available Supplier CRM rates before applying it.</p>
      <button type="button" disabled={!tour || invalidPayers || hasIncompleteDates || groupSize < 1 || loading}
        onClick={() => void prepare()} className={actionButtonClass("review")}>
        {loading ? "Checking itinerary and CRM rates…" : proposal ? "Check rates again" : "Prepare quote draft"}
      </button>
      {!tour&&<p className="text-sm text-blue-950">Select a tour in Tour &amp; group to prepare an itinerary.</p>}
      {invalidPayers&&<p role="status" className="text-sm text-amber-950">Enter the number of paying pilgrims before checking rates.</p>}
      {tour&&proposal&&<div className="rounded-lg border border-blue-200 bg-white p-4 text-sm text-blue-950">
        <p className="font-semibold">{selectedHotels.filter(h=>h.rate).length} of {selectedHotels.length} hotel stays have a selected rate</p>
        <p className="mt-1">{proposal.ferries.length} ferry crossings · {servicePreview?.fixed.length??0} per-person rows · {servicePreview?.operational.length??0} group service rows</p>
        <p className="mt-1">Verify dates, room types and meals. Applying this proposal updates the open draft only.</p>
      </div>}
      {tour && hasIncompleteDates ? (
        <p className="text-sm text-amber-900">Enter both travel dates and make sure the end date is after the start date.</p>
      ) : null}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {proposal ? <>
        <StandardReview planner={false} version={JSON.stringify([tour?.id,groupSize,currency,selectedHotels.map(h=>h.rate?.rate.id)])}
          itinerary={tour?.itinerary?.trim()||tour?.overviewItinerary} start={startDate} end={endDate}
          hotelNights={selectedHotels.reduce((n,h)=>n+h.stay.nights,0)} agentCopy={proposal.clientBrief.briefItinerary}
          services={servicePreview?.operational} boardDates={includedHotelDinners}/>
        {selectedHotels.map(({stay,rate},i)=>{
          const items=rateChecks(rate?.rate);
          return items.length?<details key={i} className="rounded border bg-white p-2 text-sm">
            <summary className="cursor-pointer text-amber-900">{stay.city} · {items.length} rate checks</summary>
            {items.map(t=><p key={t}>{t}</p>)}
          </details>:null;
        })}
        <details className="rounded-lg border bg-white p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Review client title and daily visits</summary>
          <p className="mt-2 font-medium">{tour?.title.trim()}</p>
          {proposal.clientBrief.briefItinerary && <p className="mt-2 whitespace-pre-line">{proposal.clientBrief.briefItinerary}</p>}
          {proposal.clientBrief.warning && <p role="status" className="mt-2 text-amber-900">{proposal.clientBrief.warning}</p>}
        </details>
        <p className="text-sm text-slate-700">
          Hotel stays from {proposal.source === "procurement" ? "the Hotel Procurement schedule" : "the saved tour itinerary"}.
        </p>
        <ul className="space-y-2 text-sm">
          {proposal.hotels.map(({stay, rates, selectedRateId, issue, pendingOffers}, index) => {
            const selected = rates.find(result => result.rate.id === selectedRateId);
            return (
              <li key={index} className="space-y-2 rounded-lg border bg-white p-3">
                <p className="font-semibold">{stay.city}{stay.checkIn ? ` · ${stay.checkIn} to ${stay.checkOut} · ${stay.nights} night(s)` : ""}</p>
                {stay.hotelName && <p>Planned hotel in itinerary: {stay.hotelName}</p>}
                {issue ? <p className="text-amber-900">{issue}</p> : (
                  <label className="block">Supplier rate
                    <select value={selectedRateId} onChange={event => {
                      const id = event.target.value;
                      setProposal(current => current && {...current, hotels: current.hotels.map((hotel, position) =>
                        position === index ? {...hotel, selectedRateId: id} : hotel)});
                    }} className="ml-2 max-w-full rounded border p-2">
                      <option value="">Leave rate pending</option>
                      {rates.map(({supplier, rate, effectiveCost, currencyConversion}) => (
                        <option key={rate.id} value={rate.id}>{supplier.name} · {rate.name} · {rate.currency} {effectiveCost.doubleTwinPerPersonPerNight} Double/Twin per person/night{currencyConversion ? ` · from ${currencyConversion.sourceCurrency}` : ""}</option>
                      ))}
                    </select>
                  </label>
                )}
                {pendingOffers?.map(offer => (
                  <p key={offer.offerId} className="text-amber-900">
                    <Link href={`/admin/suppliers/${encodeURIComponent(offer.supplierId)}#hotel-received-offers`} target="_blank" rel="noopener noreferrer"
                      className="font-semibold underline">{offer.supplierName}</Link>
                    <span> · {offer.nextStep}</span>
                  </p>
                ))}
                {selected ? <p className="text-xs text-slate-700">
                  {selected.effectiveCost.singlePerPersonPerNight === null
                    ? "Single price pending."
                    : `Single ${selected.rate.currency} ${selected.effectiveCost.singlePerPersonPerNight} per person/night.`}
                  {" "}Confirm allotment and supplier terms before sending.
                  {selected.rate.minimumRooms ? ` Minimum: ${selected.rate.minimumRooms} rooms.` : ""}
                  {selected.rate.rateRestrictions ? ` Rate restrictions: ${selected.rate.rateRestrictions}` : ""}
                </p> : null}
                {selected?.currencyConversion && <p className="text-xs text-amber-900">{hotelQuoteExchangeLabel(selected.currencyConversion)}</p>}
                {selected?.offerWarnings?.length ? (
                  <ul className="list-disc pl-5 text-xs text-amber-900">{selected.offerWarnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
                ) : null}
              </li>
            );
          })}
        </ul>
        {servicePreview && (servicePreview.fixed.length > 0 || servicePreview.operational.length > 0) && (
          <details className="rounded-lg border bg-white p-3 text-sm">
            <summary className="cursor-pointer font-semibold">Review itinerary service rows</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {servicePreview.fixed.map(({label, quantity}, index) => (
                <li key={`per-person-${index}`}>{label} · Quantity {quantity}</li>
              ))}
              {servicePreview.operational.map(({label, numberOfDays}, index) => (
                <li key={`operational-${index}`}>{label} · {numberOfDays} day(s)</li>
              ))}
            </ul>
            <p className="mt-2 text-slate-700">Check supplier costs and meals covered by the selected hotel rate before approval.</p>
          </details>
        )}
        <ul className="list-disc space-y-1 pl-5 text-sm text-amber-900">
          {proposal.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
          <li>Review transport, guides, entrances, meals and other services in the quote builder.</li>
        </ul>
        <button type="button" onClick={() => {
          if (servicePreview) onApply(selectedHotels, servicePreview, proposal.warnings, proposal.clientBrief.briefItinerary);
        }} className={actionButtonClass("review")}>
          Apply to this draft
        </button>
      </> : null}
    </section>
  );
}
