import type { HotelContact } from "./hotelProcurement";
import type { HotelCrmEntry } from "./hotelCrmProfile";
import { safePublicUrl } from "./hotelWebResearch";

export function hotelPhone(hotel: HotelContact) {
  return hotel.phone?.trim() || hotel.contacts.find(c => c.isPrimary && c.phone?.trim())?.phone?.trim()
    || hotel.contacts.find(c => c.phone?.trim())?.phone?.trim() || "";
}

// A saved public-source address can be displayed without making it an inquiry recipient.
export function additionalContacts(hotel: HotelContact, recipient: string) {
  const seen = new Set([recipient.trim().toLowerCase()]);
  return [hotel.email, ...hotel.contacts.map(c => c.email)].flatMap(value => {
    const email = value?.trim();
    if (!email || seen.has(email.toLowerCase())) return [];
    seen.add(email.toLowerCase());
    return [email];
  });
}

export function fieldPresent(hotel: HotelContact, entry: HotelCrmEntry) {
  if (entry.kind === "contact") return hotel.contacts.some(c =>
    c.email?.trim().toLowerCase() === entry.value.toLowerCase());
  if (entry.kind === "fact") return hotel.researchFacts?.includes(
    `Public research note: ${entry.value} | Public source: ${entry.sourceUrl}`) ?? false;
  const saved = hotel[entry.kind]?.trim();
  return entry.kind === "email" ? saved?.toLowerCase() === entry.value.toLowerCase() : saved === entry.value;
}

export function missingFields(hotel: HotelContact, entries: HotelCrmEntry[]) {
  return entries.filter(entry => {
    if (!safePublicUrl(entry.sourceUrl)) return false;
    if (entry.kind === "contact" || entry.kind === "fact") return !fieldPresent(hotel, entry);
    return !hotel[entry.kind]?.trim();
  });
}

// Similar names are a review cue only. Never merge records or choose a supplier by similarity.
export function propertyKey(name: string) {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/\bconf\b/g,"conference").replace(/\bcentre\b/g,"center")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

// Public leads checked 22 Dec 2026. Used only as editable CRM suggestions.
// Never use them for inquiry routing, approval, or confirmation of availability.
const leads = [
  ["Kotor Bay", "Montenegro", "HUMA Kotor Bay Hotel and Villas", "reservations@humahotel.me", "+382 67 075 484", "https://www.humahotel.me/contact/"],
  ["Tirana", "Albania", "Tirana International Hotel & Conference Centre", "reservation@tiranainternational.com", "+355 4 223 41 85", "https://tiranainternational.com/en/contact"],
  ["Pristina", "Kosovo", "Mercure Prishtina City", "HB762-RE@ACCOR.COM", "+383 48 348 348", "https://all.accor.com/hotel/B762/index.en.shtml"],
  ["Ohrid", "North Macedonia", "Hotel Tino Sveti Stefan", "info@hoteltinosvstefan.mk", "+389 46 209 340", "https://hoteltinosvstefan.mk/"],
  ["Skopje", "North Macedonia", "Skopje Marriott Hotel", "skopje.sales@marriott.com", "+389 2 510 2510", "https://www.linkedin.com/posts/skopje-marriott-hotel_marriott-marriottbonvoyevents-marriotthotels-activity-6924698715395915776-7l-a"],
] as const;

export function contactLead(hotel: Pick<HotelContact, "name"|"city"|"country">) {
  const match = leads.find(([city,country,name]) =>
    propertyKey(hotel.city ?? "").replace(/^prishtina$/, "pristina") === propertyKey(city)
    && propertyKey(hotel.country ?? "") === propertyKey(country)
    && propertyKey(hotel.name) === propertyKey(name));
  if (!match) return;
  return {email:match[3], phone:match[4], sourceUrl:match[5]};
}
