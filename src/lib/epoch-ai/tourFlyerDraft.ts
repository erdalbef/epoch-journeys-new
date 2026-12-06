import { z } from "zod";
import { itineraryDays, itineraryTravelDates } from "./hotelStayCities";

const field = (max: number) => z.string().trim().max(max);
export const FLYER_BANNER_MAX_BYTES = 900_000;
export const FLYER_BANNER_WIDTH = 1780;
export const FLYER_BANNER_HEIGHT = 312;
export const FLYER_PHOTO_LICENSE = "https://creativecommons.org/licenses/by/4.0/";

export const flyerBannerCreditsSchema = z.array(z.object({
  panel: z.number().int().min(1).max(4),
  author: field(64).min(1).refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value)),
  commonsPageId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
})).max(4).refine((credits) => new Set(credits.map(({ panel }) => panel)).size === credits.length);

export type FlyerBannerCredit = z.infer<typeof flyerBannerCreditsSchema>[number];

export const tourFlyerSchema = z.object({
  title: field(150).min(1, "Enter a flyer title."),
  destinations: field(300),
  itinerary: field(24000).min(1, "Load a tour itinerary."),
  travelDates: field(110).min(1, "Enter the travel dates."),
  inclusions: field(1300),
  exclusions: field(1000).default(""),
  priest: field(120).min(1, "Enter the priest's name."),
  groupLeader: field(120).min(1, "Enter the group leader's name."),
  groupLeaderContact: field(150),
  price: field(140).min(1, "Enter the tour price."),
  priceNote: field(140),
  earlyDiscount: field(140),
  singleSupplement: field(80),
  deposit: field(150),
  paymentSchedule: field(700).min(1, "Enter the payment schedule."),
});

export type TourFlyerDraft = z.infer<typeof tourFlyerSchema>;

export type FlyerTourSource = {
  title: string;
  destinations: string;
  itinerary: string;
  inclusions: string;
  exclusions?: string;
  photos: string[];
};

export function flyerSourceDraft(source: FlyerTourSource): TourFlyerDraft {
  const dates = itineraryTravelDates(normalizeItinerary(source.itinerary));
  const formatter = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });
  return {
    title: source.title,
    destinations: source.destinations,
    itinerary: source.itinerary,
    inclusions: source.inclusions,
    exclusions: source.exclusions ?? "",
    travelDates: dates ? formatter.formatRange(new Date(dates.startDate), new Date(dates.endDate)) : "",
    priest: "",
    groupLeader: "",
    groupLeaderContact: "",
    price: "",
    priceNote: "",
    earlyDiscount: "",
    singleSupplement: "",
    deposit: "",
    paymentSchedule: "",
  };
}

function normalizeItinerary(itinerary: string) {
  return itinerary.replace(/^\s{0,3}#{1,6}\s+/gm, "").replace(/\*\*/g, "");
}

export function flyerItinerary(itinerary: string) {
  const text = normalizeItinerary(itinerary);
  const days = itineraryDays(text);
  if (days.length === 0) return [{ heading: "", body: text.trim() }];
  const opening = text.slice(0, text.indexOf(days[0].heading)).trim();
  const entries = days.map(({ heading, block }) => ({ heading: heading.trim(), body: block.trim() }));
  return opening ? [{ heading: "", body: opening }, ...entries] : entries;
}

export function flyerTravelDates(draft: TourFlyerDraft) {
  const dateLabel = draft.travelDates.replace(/\s*[–—]\s*/g, " – ");
  const stated = /\s*\(?(\d+)\s+(days?|nights?)\s*(?:\/|–|-)\s*(\d+)\s+(days?|nights?)\s*\)?\s*$/i.exec(dateLabel);
  const formatDuration = (nights: number, days: number) =>
    `${nights} ${nights === 1 ? "night" : "nights"} / ${days} ${days === 1 ? "day" : "days"}`;
  if (stated) {
    const firstIsNights = /^night/i.test(stated[2]);
    if (firstIsNights !== /^night/i.test(stated[4])) {
      const nights = Number(stated[firstIsNights ? 1 : 3]);
      const days = Number(stated[firstIsNights ? 3 : 1]);
      return `${dateLabel.slice(0, stated.index).trimEnd()} (${formatDuration(nights, days)})`;
    }
  }
  if (/\b(?:days?|nights?)\b/i.test(dateLabel)) return dateLabel;
  const dates = itineraryTravelDates(normalizeItinerary(draft.itinerary));
  if (!dates) return dateLabel;
  const nights = Math.round((Date.parse(dates.endDate) - Date.parse(dates.startDate)) / 86_400_000);
  return nights > 0 ? `${dateLabel} (${formatDuration(nights, nights + 1)})` : dateLabel;
}

export function flyerRequestTour(message: string) {
  const match = message.trim().match(/^(?:(?:please|can you|could you)\s+)?(?:(?:prepare|create|make|generate|draft|design|give me|i need)\s+)?(?:(?:a|the|me a)\s+)?(?:glory tours?\s+)?(?:tour\s+)?flyer\s+for\s+([^\r\n]+)$/i);
  return match?.[1].trim().replace(/^[“"]|[”".!?]+$/g, "").trim() || null;
}

export function flyerFilename(title: string) {
  const slug = title.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-").slice(0, 80).replace(/^-+|-+$/g, "");
  return `${slug || "pilgrimage"}-glory-tours-flyer.docx`;
}
