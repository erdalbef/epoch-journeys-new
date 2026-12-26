import {massDay} from "./hotelChurchPlan";
import {propertyKey} from "./hotelContactReview";
import type {HotelContact, ProcurementStay} from "./hotelProcurement";
import type {HotelSupplierResearch} from "./hotelSupplierResearch";
import {safePublicUrl} from "./hotelWebResearch";

// Stay IDs are regenerated from the schedule on each mount. Preserve only
// the destination, dates and position, never the contact or approval state.
export function stayMarker(stay: ProcurementStay) {
  return JSON.stringify([stay.city.trim().toLowerCase(), stay.checkIn, stay.checkOut, stay.ferry?.day ?? null]);
}

export function restoreStay(stays: ProcurementStay[], stored: string | null) {
  if (!stored) return;
  try {
    const value = JSON.parse(stored);
    if (!Number.isInteger(value.index) || typeof value.marker !== "string") return;
    const matches = stays.filter(stay => stayMarker(stay) === value.marker);
    if (matches.length === 1) return matches[0].id;
    const original = stays[value.index];
    if (original && stayMarker(original) === value.marker) return original.id;
  } catch { /* Ignore expired or invalid tab state. */ }
}

export type QuoteSelection = {name: string; supplierId?: string};

export function toggleQuote(current: QuoteSelection[], choice: QuoteSelection, checked: boolean) {
  const others = current.filter(item => choice.supplierId ? item.supplierId !== choice.supplierId :
    item.supplierId || item.name !== choice.name);
  return checked ? [...others, choice] : others;
}

// A research lead must never acquire another property's recipient by name.
export function draftHotel(choice: QuoteSelection, hotels: HotelContact[]) {
  if (!choice.supplierId) return;
  const candidates = hotels.filter(item => item.id === choice.supplierId && item.name === choice.name);
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function propertyMatches(name: string, city: string, country: string, hotels: HotelContact[]) {
  const key = propertyKey(name);
  return hotels.filter(h => key && propertyKey(h.name) === key &&
    propertyKey(h.city || "") === propertyKey(city) &&
    (!country || !h.country || propertyKey(h.country) === propertyKey(country)));
}

export function registrationIssues(stay: ProcurementStay, locationReady: boolean, checked: boolean, phone: string) {
  const issues: string[] = [];
  if (!locationReady) issues.push("Enter the hotel city and country.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(stay.checkIn) || !/^\d{4}-\d{2}-\d{2}$/.test(stay.checkOut) ||
      stay.checkOut <= stay.checkIn) issues.push("Check the arrival and departure dates.");
  if (!Number.isInteger(stay.rooms) || stay.rooms < 1 || stay.rooms > 250) issues.push("Enter 1 to 250 rooms.");
  const stayReady = !issues.length;
  if (!checked) issues.push("Review the published email and tick the contact box.");
  if (!phone.trim()) issues.push("Add the published phone number.");
  return {stayReady, issues};
}

// Reuse matched evidence from the same property's shortlist if a more
// detailed lookup has gaps. Never combine alternative email/source pairs.
export function combineResearch(current?: HotelSupplierResearch, initial?: HotelSupplierResearch) {
  if (!current || !initial) return current || initial;
  return {
    ...current,
    contacts: current.contacts.length ? current.contacts : initial.contacts,
    phone: current.phone ?? initial.phone,
    suggestedFacilitiesSource: safePublicUrl(current.suggestedFacilitiesSource) ||
      safePublicUrl(initial.suggestedFacilitiesSource) || undefined,
    facilities: current.facilities.some(f => f.evidence) ? current.facilities : initial.facilities,
  };
}

// An itinerary or saved stay may propose hotel Mass. The current church
// booking decision belongs to this visit and date, not to the supplier.
export function churchDecisionKey(stay:ProcurementStay) {
  return JSON.stringify([stay.id,stay.city,stay.country,stay.checkIn,stay.checkOut,stay.massDate || stay.checkIn]);
}

export function stayForHotelDraft(plan:ProcurementStay, churchUnavailable?:string):ProcurementStay {
  const day=plan.massDate || plan.checkIn;
  const dayInfo=massDay(day);
  const valid=Boolean(dayInfo && !dayInfo.blocked && plan.city.trim() && plan.checkIn && plan.checkOut && plan.checkIn<plan.checkOut &&
    day>=plan.checkIn && day<=plan.checkOut && !plan.ferry);
  return {...plan,massRoom:Boolean(valid && plan.massRoom && churchUnavailable===churchDecisionKey(plan))};
}
