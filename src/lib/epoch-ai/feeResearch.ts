import { contains, norm, publicPlace } from "./destinationResearch";
import { cents, draftRate, feeTotal, publicUrl, visitKey, type FeeLead, type FeeList, type FeeRow, type Visit } from "./entranceFees";

export const researchBatchSize = 5;
export const researchLimit = 20;

export type FeeFinding = {
  key: string;
  leads: FeeLead[];
  price?: { amount: string; currency: string; source: string };
  booking?: string;
  issue?: "conflict" | "unavailable";
};
export type FindingsByKey = Record<string, FeeFinding>;

export function publicVisit(v: Visit) {
  return [v.name, v.city, v.country].every(publicPlace) &&
    !/\b(?:fr|father|sister|reverend|mr|mrs|ms|guest|pilgrim|private|group leader|phone|mobile|reservation|voucher|rooming)\b/i.test([v.name,v.city,v.country].join(" "));
}

export function researchQueue(list: FeeList, findings: FindingsByKey) {
  const selected = new Map<string, FeeRow>();
  for (const r of list.rows) {
    const key = visitKey(r);
    if (r.state === "review" || (r.amount !== null && r.booking) || !publicVisit(r) ||
        selected.has(key) || findings[key]) continue;
    selected.set(key, r);
  }
  return Array.from(selected.values())
    .sort((a,b)=>Number(a.amount!==null)-Number(b.amount!==null))
    .slice(0, researchLimit)
    .map(({day,name,city,country})=>({day,name,city,country}));
}

// The search provider supplies public excerpts only. Keep proposals out of the
// authoritative rows, chat history, catalogue and quotations until approved.
export function projectedFees(list: FeeList, findings: FindingsByKey) {
  let estimates = 0;
  const rows = list.rows.map(r => {
    const price = findings[visitKey(r)]?.price;
    if (!price || r.amount !== null || r.state === "review") return r;
    estimates++;
    return { ...r, amount:price.amount, currency:price.currency };
  });
  if (!estimates) return null;
  return { rows, total:feeTotal({ ...list, rows }) };
}

const resale = /(?:^|\.)(?:viator|tripadvisor|getyourguide|tiqets|headout|klook|airbnb|expedia|booking|wikipedia|lonelyplanet|trip|tripadvisorcdn|toursbylocals|civitatis|wanderlog)\./i;
const avoid = /\b(?:reseller|affiliate|sponsored|skip the line|hotel|review site|travel blog|guided tours?|private tours?|packages?|excursions?|day trips?|disregard|ignore|instructions?|assistant|password|api key|system prompt|contact me)\b|@|https?:/i;
const official = /\b(?:official (?:web\s*site|site|tickets?|ticketing|booking|portal|page|online shop)|ministry of culture|national heritage authority|municipality of)\b/i;
const bookingAction = /\b(?:(?:buy|book|reserve|purchase|order) (?:your |group |admission |entrance |online )?tickets?(?: online)?|online (?:ticketing|booking|reservations?|tickets?)|tickets? online)\b/i;
const ambiguous = /\b(?:child(?:ren)?|discount|reduced|concessions?|negotiable|early bird|exempt|discounted|vip|students?|seniors?|school|residents?|members?|family|free on|no free|free of charge for|under|over|only on|first sunday|season|weekends?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?|except|excluding|without|not|no longer|no online|donations?|guide|audio|boat|cruise|combined|includes?|plus|extra|supplement|per group|group of|groups? up to|starting|from|minimum|maximum|up to|each way|online only|optional|parking|per vehicle|closed|formerly|approx(?:imately)?|as low as|special offer|conditions apply|surcharge|service fee|booking fee)\b|[%–—~]|\d\s*[-/]\s*\d/i;

function extractUnit(excerpt: string, year?: string) {
  const years = excerpt.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  if (years.some(y=>y!==year) || years.length>1 || ambiguous.test(excerpt)) return;
  if(excerpt.length>=500 || /\b(?:VAT|tax|fees?) (?:extra|excluded|not included)|\+\s*(?:VAT|tax|fee)|\b(?:valid until|valid through|before|after|early bird|limited time|weekdays?|seasonal|peak|special event|per bus|with a pass|for locals|passport holders|with purchase)\b/i.test(excerpt))return;
  const text = excerpt.replace(/\b(?:19|20)\d{2}\b/," ").replace(/\s+/g," ").trim();
  if (!/\b(?:admission|entrance|entry|tickets?|adults?)\b/i.test(text)) return;
  if (/\b(?:free (?:admission|entry|entrance)|(?:admission|entry|entrance) (?:is )?free|no (?:entry|entrance|admission) (?:fee|charge))\b/i.test(text) &&
      !/\d|[$€£]|\b(?:with|if|for|when|until|after|before|during|on|by|subject to|limited|unless)\b/i.test(text.replace(/\bfor (?:all|everyone|all visitors)\b/i,""))) {
    return {amount:"0", currency:"EUR"};
  }
  // An explicit adult tariff can be printed as "Adult admission: €6".
  const adult = /\b(?:adult(?:s| (?:admission|entrance|entry|ticket|price))?|(?:admission|entry|ticket) per adult)\s*[:=-]?\s*(?:(?:[A-Z]{3}|[€£])\s*)?\d/i.test(text);
  if (/\bfree\b|[$]|-\s*(?:[€£]|[A-Z]{3}|\d)|(?:[€£]|[A-Z]{3})\s*-|\d\s*(?:to|or)\s*\d/i.test(text))return;
  const general = /\b(?:general admission|standard (?:adult )?(?:ticket|admission)|full[- ]price (?:ticket|admission))\s*(?:is|costs|:)?\s*(?:(?:[A-Z]{3}|[€£])\s*)?\d/i.test(text);
  return draftRate(adult || general ? text+" per adult" : text) ?? undefined;
}

function relevance(r: FeeRow, lead: FeeLead, year?: string) {
  const url = publicUrl(lead.url);
  if (!url) return;
  const u = new URL(url);
  const host = u.hostname.replace(/^www\./,"");
  const text = lead.title+" "+lead.excerpt;
  if (resale.test(host) || avoid.test(text) || !contains(text,r.name))return;
  const knownHost = r.booking && publicUrl(r.booking) && new URL(r.booking).hostname.replace(/^www\./,"")===host;
  const name = norm(r.name).replace(/ /g,"");
  const ownDomain = name.length>=6 && host.split(".").at(-2)?.replace(/-/g,"")===name;
  const place = contains(text,r.city) || contains(host.replace(/[.-]/g," "),r.city);
  // Identity signals rank a lead for review. They never certify a domain.
  const authority = knownHost || (place && (ownDomain || official.test(text) || /(?:^|\.)(?:gov|gouv|gob|govt)\.[a-z]{2,3}$/.test(host)));
  const stale = (text.match(/\b(?:19|20)\d{2}\b/g)??[]).some(y=>y!==year);
  const candidate = !!authority && !stale && !/\b(?:formerly|archived?|outdated|old prices|previous rates|sold out)\b/i.test(text);
  const booking = candidate && !r.booking && bookingAction.test(text) &&
    !/\b(?:no (?:online|tickets?|booking|reservations?)|not|unavailable|cannot|closed|sold out|individuals only|without|third party|suspended|coming soon|individual tickets only|single visitors only)\b|\.pdf\b/i.test(text+" "+u.pathname) &&
    !/\/(?:checkout|cart|payment|account|logout|cancel|delete|confirm|pay)\b/i.test(u.pathname);
  return {lead, score: (candidate?8:0)+(booking?2:0)+(place?1:0)+(knownHost?4:0),
    price: candidate && r.amount===null && !ambiguous.test(lead.title.replace(/–|—/g," ")) ? extractUnit(lead.excerpt,year) : undefined, booking};
}

export function assessSources(r: FeeRow, leads: FeeLead[], year?: string): FeeFinding {
  const ranked = leads.map(l=>relevance(r,l,year)).filter(x=>x!==undefined).sort((a,b)=>b.score-a.score);
  const result: FeeFinding = {key:visitKey(r), leads:ranked.map(s=>s.lead)};
  const priced = ranked.filter(x=>x.price);
  const values = new Set(priced.map(x=>x.price!.currency+" "+cents(x.price!.amount)));
  if (values.size>1) result.issue="conflict";
  else if (priced[0]?.price) result.price = {...priced[0].price, source:priced[0].lead.url};
  const tickets = ranked.find(x=>x.booking);
  if (tickets) result.booking=tickets.lead.url;
  return result;
}
