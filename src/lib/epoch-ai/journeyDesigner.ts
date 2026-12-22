import { itineraryDays } from "./hotelStayCities";

export type SourcePattern = "arrival_only" | "overnight_flight" | "same_day_flight_and_arrival" | "unclear";
export type JourneySource = { dayOnePattern: SourcePattern; hotelNights: number | null };
export type JourneyIdea = { id: string; title: string; detail: string; days: number[] };

export function validSource(value: unknown): value is JourneySource {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.dayOnePattern === "string" &&
    ["arrival_only", "overnight_flight", "same_day_flight_and_arrival", "unclear"].includes(v.dayOnePattern) &&
    (v.hotelNights === null || (typeof v.hotelNights === "number" && Number.isInteger(v.hotelNights) &&
      v.hotelNights >= 0 && v.hotelNights <= 39));
}

// Local reading prompts. A word match never verifies a service or an arrangement.
export function journeyIdeas(text: string, duration: number, outbound: boolean): JourneyIdea[] {
  if (!text.trim()) return [];
  const days = itineraryDays(text);
  const ideas: JourneyIdea[] = [];
  if (days.length !== duration || !days.length || days.some((d,i) => d.day !== i+1)) {
    return [{id:"structure", title:"Check the day sequence", days:[],
      detail:"Compare the numbered headings with the requested duration. Report gaps or repeated days in review notes. Never invent a missing commitment."}];
  }
  const onSite = days.slice(outbound ? 1 : 0).map(d => ({day:d.day, text:d.heading+"\n"+d.block}));
  const full = onSite.slice(1,-1);
  function add(id:string, title:string, detail:string, rows:typeof onSite) {
    if (rows.length) ideas.push({id,title,detail,days:rows.map(d=>d.day)});
  }
  add("mass","Review the Mass plan","Where Mass is missing or unclear, suggest a Catholic church, shrine or chapel subject to verification and a permitted hotel fallback for review. Respect stated exceptions and avoid duplicate Masses.",
    onSite.filter(d => !/\b(?:no|skip|without)\s+(?:holy\s+)?mass\b|mass\s*:\s*(?:none|no\b|n\/a|omitted)/i.test(d.text) &&
      (!/\bmass\b/i.test(d.text) || /\bmass\b[ \t:–-]*(?:$|tbd|pending|unknown|to be)/im.test(d.text))));
  add("prayer","Give the main shrine time","Explain the spiritual purpose of the visit and suggest quiet prayer time before adding optional sightseeing.",
    onSite.filter(d => /\b(shrine|sanctuary|basilica|cathedral|abbey|grotto)\b/i.test(d.text) &&
      !/\b(prayer|reflection|adoration|silence|meditation)\b/i.test(d.text)));
  add("access","Offer a gentler approach","Suggest a shorter or step-free option and a meeting point. Flag access and coach drop-off for verification.",
    onSite.filter(d => /\b(steps|stairs|steep|uphill|cobblestones|uneven)\b/i.test(d.text) &&
      !/\b(step[- ]free|accessible alternative|lift|elevator)\b/i.test(d.text)));
  add("break","Check the coach plan","If driving approaches two hours, propose a 30-minute comfort stop. Verify actual driving time.",
    onSite.filter(d => /\b(coach|drive|driving|bus)\b/i.test(d.text) &&
      !/\b(comfort|rest|coffee|service) (break|stop)s?\b/i.test(d.text)));
  add("lunch","Protect the lunch break","Allow at least 90 minutes for lunch where needed. Preserve any existing inclusions and free time.",
    full.filter(d => !/\blunch\b/i.test(d.text) || /\blunch\b[^\n.]{0,20}\b(?:[1-8]?\d\s*min(?:ute)?s?|1\s*(?:h|hour))\b(?!\s*\d)/i.test(d.text)));
  add("nights","Identify the overnight base","Identify unclear nights in review notes. Distinguish hotel stays from ferry, cruise or rail nights without assuming reservations.",
    onSite.slice(0,-1).filter(d => !/\bovernight(?:[ \t]*:)?[ \t]+(?!tbd\b|unknown\b|pending\b)\S/i.test(d.text)));
  if (!ideas.length) ideas.push({id:"pace",title:"Compare the pace",days:[],
    detail:"Suggest one way to reduce backtracking or make more time for prayer. Keep any change of overnight base as an option in review notes."});
  return ideas;
}

export function journeyInstructions(brief:string, revise:boolean, ideas:JourneyIdea[]) {
  const focus = revise ? ideas.map(i =>
    (i.days.length ? "Day "+i.days.join(", ")+". " : "")+i.detail) : [];
  if (!focus.length && !brief.trim()) return "";
  return [
    brief.trim(),
    revise ? "Preserve fixed visits, dates, exceptions, overnights and flight days. Put conflicts and alternative routes in review notes for approval."
      : "Design a Catholic pilgrimage around the intention and priority sites. Explain why the route works. Keep arrival gentle. Prefer two-night bases where practical.",
    "Keep the requested duration. Explain the spiritual purpose of each main visit. Give one practical alternative and its trade-off in review notes only. Flag unverified arrangements.",
    ...focus,
  ].filter(Boolean).join("\n");
}

export function generationIssue(source:JourneySource|null|undefined, outbound:boolean, revise:boolean,
  itinerary:string, brief:string, instructions:string, duration:number) {
  if (source && !revise) return "Select revision mode to keep the imported itinerary as the reference.";
  if (source?.dayOnePattern === "same_day_flight_and_arrival") return "Same-day flight and arrival require manual editing. Keep the original Day 1.";
  if ((source?.dayOnePattern === "arrival_only" && outbound) || (source?.dayOnePattern === "overnight_flight" && !outbound))
    return "Match Day 1 to the imported itinerary before preparing a proposal.";
  if (!Number.isInteger(duration) || duration < 2 || duration > 30) return "Choose a duration from 2 to 30 days.";
  if (source && source.hotelNights !== null && source.hotelNights !== duration - (outbound ? 2 : 1))
    return "The generator would change the documented hotel-night count. Keep the source and edit the working copy manually.";
  if (revise && !itinerary.trim()) return "Paste or import an itinerary first.";
  if (revise && itinerary.length > 12000) return "Revision accepts up to 12,000 characters. Edit the working copy manually. Nothing was shortened.";
  if (instructions.length > 3500) return "Shorten your brief or deselect a suggestion. The combined limit is 3,500 characters.";
  if (!instructions || (!revise && brief.trim().length < 12)) return "Describe the pilgrimage in at least 12 characters or select an improvement for a revision.";
  return "";
}
