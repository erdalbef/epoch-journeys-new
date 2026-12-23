import { itineraryDays } from "./hotelStayCities";

// Use the same calendar as the hotel planner, but display a range only when
// each numbered day has an explicit, consecutive date in its heading.
export function itineraryDates(source: string | null, duration: number): string {
  const missing = "Travel dates unverified. Check the saved itinerary.";
  if (!source || source.length > 42000 || duration < 1) return missing;
  const days = itineraryDays(source.replace(/^ {0,3}#{1,6}[ \t]+/gm,""));
  if (days.length !== duration || !days.length) return missing;
  const datePrefix = /^\s*Day\s+\d+\b[\s.,:–—-]*(?:\d{4}-\d{2}-\d{2}|[a-z]{3,9} \d{1,2},? \d{4}|\d{1,2} [a-z]{3,9} \d{4})\b/i;
  for (const [i, d] of days.entries()) {
    if (d.day !== i+1 || !d.date || !datePrefix.test(d.heading) ||
        (i > 0 && d.date !== days[i-1].nextDate)) return missing;
    // The hotel planner can infer missing dates. Check each heading on its own.
    if (itineraryDays(d.heading)[0]?.date !== d.date) return missing;
  }
  const display = new Intl.DateTimeFormat("en-GB", {
    timeZone:"UTC", year:"numeric", month:"short", day:"numeric",
  });
  const label = (i:number) => display.format(new Date(days[i].date!));
  return "Itinerary dates · "+label(0)+(duration === 1 ? "" : " – "+label(duration-1));
}
