import { DOMParser, XMLSerializer, type Element } from "@xmldom/xmldom";
import JSZip from "jszip";
import { flyerItinerary } from "./tourFlyerDraft";

export const MAX_SAVED_FLYER_BYTES = 4 * 1024 * 1024;
export const WORD_FLYER_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const DOCUMENT = "word/document.xml";
const MONTH = "January|February|March|April|May|June|July|August|September|October|November|December";
const WEEKDAY = "Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday";
const range = new RegExp(`(?:${MONTH})\\s+\\d{1,2}(?:,\\s*\\d{4})?\\s*[–—-]\\s*(?:(?:${MONTH})\\s+)?\\d{1,2},\\s*\\d{4}`, "i");
const day = new RegExp(`\\bDay +(\\d{1,2})\\s*[,.:]\\s*((?:${MONTH}) +\\d{1,2}, *\\d{4})(?:, *(${WEEKDAY}))?`, "gi");
const weekday = new RegExp(`^(\\s*[–—-]\\s*)(${WEEKDAY})\\b`, "i");
const dateFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "long" });
const weekdayFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" });
const monthYearFormat = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" });

type Paragraph = { element: Element; runs: Element[]; text: string };
type Span = { paragraph: Paragraph; start: number; end: number };
export type RepeatFlyerField = { key: string; label: string; value: string; financial?: boolean };

function paragraphsOf(document: Element): Paragraph[] {
  return Array.from(document.getElementsByTagNameNS(WORD, "p")).flatMap((element) => {
    const runs = Array.from(element.getElementsByTagNameNS(WORD, "t")).filter((run) => {
      let parent = run.parentNode;
      while (parent && parent !== element) {
        if (parent.namespaceURI === WORD && ["p", "del"].includes(parent.localName ?? "")) return false;
        parent = parent.parentNode;
      }
      return parent === element;
    });
    return runs.length ? [{ element, runs, text: runs.map((run) => run.textContent).join("") }] : [];
  });
}

function replace({ paragraph, start, end }: Span, value: string) {
  let offset = 0;
  let inserted = false;
  for (const run of paragraph.runs) {
    const text = run.textContent ?? "";
    const next = offset + text.length;
    if (offset < end && next > start) {
      run.textContent = text.slice(0, Math.max(0, start - offset)) +
        (inserted ? "" : value) + text.slice(Math.min(text.length, end - offset));
      run.setAttribute("xml:space", "preserve");
      inserted = true;
    }
    offset = next;
  }
}

function span(paragraph: Paragraph, match: RegExpMatchArray): Span {
  return { paragraph, start: match.index ?? 0, end: (match.index ?? 0) + match[0].length };
}

function unwrapLinks({ element }: Paragraph) {
  for (const link of Array.from(element.getElementsByTagNameNS(WORD, "hyperlink"))) {
    const parent = link.parentNode;
    if (!parent) continue;
    while (link.firstChild) parent.insertBefore(link.firstChild, link);
    parent.removeChild(link);
  }
}

function parseXml(xml: string) {
  if (/<!DOCTYPE/i.test(xml)) throw new Error("The Word flyer contains unsupported XML.");
  return new DOMParser({ onError(level) {
    if (level !== "warning") throw new Error("The Word flyer contains invalid XML.");
  } }).parseFromString(xml, "application/xml");
}

function dateRange(start: Date, end: Date) {
  const endText = dateFormat.format(end);
  const startText = start.getUTCFullYear() === end.getUTCFullYear()
    ? dateFormat.format(start).replace(/, \d{4}$/, "") : dateFormat.format(start);
  const right = start.getUTCMonth() === end.getUTCMonth() && start.getUTCFullYear() === end.getUTCFullYear()
    ? endText.replace(/^[A-Za-z]+ /, "") : endText;
  return `${startText} – ${right}`;
}

export async function openRepeatTourFlyer(bytes: ArrayBuffer) {
  if (bytes.byteLength > MAX_SAVED_FLYER_BYTES) throw new Error("Choose a Word flyer up to 4 MB.");
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error("Choose a valid Word .docx flyer.");
  }
  const originalXml = await zip.file(DOCUMENT)?.async("string");
  if (!originalXml || originalXml.length > 1_000_000) throw new Error("The Word flyer has no supported document body.");
  const xml: string = originalXml;
  const root = parseXml(xml).documentElement;
  if (!root) throw new Error("The Word flyer has no supported document body.");
  const paragraphs = paragraphsOf(root);
  const registrationSection = paragraphs.find(({ text }) => /^\s*REGISTRATION FORM\s*:/i.test(text));
  const calendarSection = paragraphs.find(({ text }) => /^\s*[A-Za-z]+ \d/.test(text) && range.test(text));
  const itineraryStart = paragraphs.findIndex(({ text }) => /^\s*ITINERARY\s*$/i.test(text));
  const reservations = paragraphs.findIndex(({ text }) => /for more information and reservations/i.test(text));
  const beforeTerms = paragraphs.findIndex(({ text }) => /^\s*TERMS AND CONDITIONS\s*$/i.test(text));
  if (!registrationSection || !calendarSection || itineraryStart < 0 || reservations <= itineraryStart || beforeTerms <= reservations) {
    throw new Error("The Word file needs the Glory Tours dates, itinerary, reservations and registration sections.");
  }

  const registration: Paragraph = registrationSection;
  const calendar: Paragraph = calendarSection;
  const travel = calendar.text.match(range)!;
  const days = paragraphs.slice(itineraryStart + 1, reservations).flatMap((paragraph) =>
    Array.from(paragraph.text.matchAll(day), (match) => ({ paragraph, match, number: Number(match[1]) })));
  if (!days.length || days.some(({ number }, index) => number !== index + 1)) {
    throw new Error("The flyer needs consecutive numbered itinerary days with full dates.");
  }
  const priorStart = new Date(`${days[0].match[2]} UTC`);
  if (!Number.isFinite(priorStart.getTime())) throw new Error("The first itinerary date could not be read.");
  const startDate = priorStart.toISOString().slice(0, 10);
  const oldRegistrationDates = registration.text.match(range);
  if (!oldRegistrationDates) throw new Error("The registration form needs its original travel dates.");
  const registrationMatch: RegExpMatchArray = oldRegistrationDates;

  const fields: RepeatFlyerField[] = [];
  const edits = new Map<string, Span>();
  function add(key: string, label: string, paragraph: Paragraph | undefined, pattern: RegExp, financial = false) {
    const match = paragraph?.text.match(pattern);
    if (!paragraph || !match || !match[0].trim()) return;
    fields.push({ key, label, value: match[0].trim(), financial });
    const edit = span(paragraph, match);
    edits.set(key, { ...edit, start: edit.start + match[0].length - match[0].trimStart().length });
  }
  const price = paragraphs.find(({ text }) => /^\s*TOUR PRICE\s*:/i.test(text));
  add("priest", "Spiritual director", paragraphs.find(({ text }) => /^\s*SPIRITUAL DIRECTOR\s*:/i.test(text)), /(?<=:)\s*\S.*\S|(?<=:)\s*\S/);
  add("contact", "Reservations contact name, phone and email", paragraphs.slice(reservations + 1, beforeTerms)[0], /\S.*\S|\S/);
  add("attention", "Registration form contact name", paragraphs.find(({ text }) => /^\s*Attn:/i.test(text)), /(?<=:)\s*\S.*\S|(?<=:)\s*\S/);
  add("price", "Tour price and basis", price, /(?<=:)\s*.+?(?=\s+Early registration|$)/i, true);
  add("discount", "Early registration discount", price, /Early registration.+/i, true);
  const terms = paragraphs.slice(paragraphs.indexOf(registration) + 1);
  for (const [key, label, pattern] of [
    ["single", "Single supplement", /With Extra Charge Of.+/i],
    ["deposit", "Deposit line", /^(?:\s*Deposit\s*\$|\s*\$[\d,.]+\s+deposit\b).*/i],
    ["second", "Second payment line", /^\s*(?:2nd|second)\s+payment\s+.*\$/i],
    ["third", "Third payment line", /^\s*(?:3rd|third)\s+payment\s+.*\$/i],
    ["balance", "Balance line", /^\s*(?:final\s+payment|balance)\s+.*\$/i],
  ] as const) {
    add(key, label, terms.find(({ text }) => pattern.test(text)), key === "single" ? pattern : /\S.*\S|\S/, true);
  }
  // Current flyers can contain other installment labels. Keep labels as printed and expose each line.
  terms.forEach((paragraph, index) => {
    if (/^\s*(?=.*\b(?:payment|balance|deposit)\b)(?=.*\$)(?!.*_{3}).{1,180}$/i.test(paragraph.text) &&
        !Array.from(edits.values()).some((edit) => edit.paragraph === paragraph) &&
        !/credit card|method of payment|your deposit|enclosed/i.test(paragraph.text)) {
      add(`payment-${index}`, "Payment line", paragraph, /\S.*\S|\S/, true);
    }
  });
  if (!edits.has("priest") || !edits.has("contact") || !edits.has("price")) {
    throw new Error("The Word flyer needs labeled spiritual director, price and reservations contact fields.");
  }

  function changedDays(itinerary: string) {
    if (!itinerary.trim()) return [];
    const normalize = (text: string) => text.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const route = (text: string) => normalize(text.replace(weekday, "$1").replace(/^\s*[–—:-]\s*/, ""));
    const latest = new Map(flyerItinerary(itinerary).flatMap(({ heading, body }) => {
      const dated = Array.from(heading.matchAll(day))[0];
      const generic = /^Day\s+(\d+)\s*[–—.:-]\s*(.*)/i.exec(heading);
      if (dated) return [[Number(dated[1]), { heading: route(heading.slice(dated[0].length)), body: normalize(body) }]] as const;
      if (generic) return [[Number(generic[1]), { heading: route(generic[2]), body: normalize(body) }]] as const;
      return [];
    }));
    if (!latest.size) return ["The selected itinerary could not be compared by day."];
    const lastParagraph = paragraphs[reservations];
    const output = days.flatMap(({ paragraph, match, number }, index) => {
      const next = days[index + 1];
      const heading = paragraph.text.slice((match.index ?? 0) + match[0].length);
      const end = paragraphs.indexOf(next?.paragraph ?? lastParagraph);
      const body = paragraphs.slice(paragraphs.indexOf(paragraph) + 1, end).map((row) => row.text);
      if (next?.match.index) body.push(next.paragraph.text.slice(0, next.match.index));
      const newer = latest.get(number);
      latest.delete(number);
      return newer?.heading === route(heading) && newer.body === normalize(body.join(" "))
        ? [] : [newer ? `Day ${number} has different itinerary text.` : `Day ${number} is missing from the selected itinerary.`];
    });
    return [...output, ...Array.from(latest.keys(), (number) => `Day ${number} is new in the selected itinerary.`)];
  }

  async function revise(newStart: string, changes: Record<string, string>) {
    const start = new Date(`${newStart}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newStart) || !Number.isFinite(start.getTime()) ||
        start.toISOString().slice(0, 10) !== newStart || start.getUTCFullYear() < 1900 || start.getUTCFullYear() > 9990) {
      throw new Error("Enter a valid departure date.");
    }
    const output = await JSZip.loadAsync(bytes);
    const revised = parseXml(xml);
    const updated = paragraphsOf(revised.documentElement!);
    const replacements: (Span & { value: string })[] = [];
    function change(edit: Span, value: string) {
      replacements.push({ ...edit, paragraph: updated[paragraphs.indexOf(edit.paragraph)], value });
    }
    for (const field of fields) {
      const value = changes[field.key]?.trim();
      if (value && value !== field.value) {
        const edit = edits.get(field.key)!;
        change(edit, value);
      }
    }
    if (newStart !== startDate) {
      const dayDate = (number: number) => new Date(start.getTime() + (number - 1) * 86_400_000);
      const dates = dateRange(start, dayDate(days.length));
      change(span(calendar, travel), dates);
      change(span(registration, registrationMatch), dates);
      const priorSeason = monthYearFormat.format(priorStart);
      for (const paragraph of [paragraphs[0], registration]) {
        const index = paragraph.text.toLowerCase().indexOf(priorSeason.toLowerCase());
        if (index >= 0 && (paragraph !== registration || index + priorSeason.length <= (registrationMatch.index ?? 0))) {
          const season = monthYearFormat.format(start);
          const original = paragraph.text.slice(index, index + priorSeason.length);
          change({ paragraph, start: index, end: index + priorSeason.length }, original === original.toUpperCase() ? season.toUpperCase() : season);
        }
      }
      for (const { paragraph, match, number } of days) {
        const date = dayDate(number);
        const prefix = match[0].slice(0, match[0].indexOf(match[2]));
        const name = weekdayFormat.format(date);
        change(span(paragraph, match), prefix + dateFormat.format(date) + (match[3] ? `, ${name}` : ""));
        const offset = (match.index ?? 0) + match[0].length;
        const trailing = weekday.exec(paragraph.text.slice(offset));
        if (!match[3] && trailing) change({ paragraph, start: offset, end: offset + trailing[0].length }, trailing[1] + name);
      }
    }
    const director = changes.priest?.trim();
    if (director && director !== fields.find(({ key }) => key === "priest")?.value) {
      const oldEnd = (registrationMatch.index ?? 0) + registrationMatch[0].length;
      const credit = /^\s*[–—-]\s*(\S.*\S|\S)/.exec(registration.text.slice(oldEnd));
      if (credit) {
        change({ paragraph: registration, start: oldEnd + credit[0].indexOf(credit[1]), end: oldEnd + credit[0].length }, director);
      }
    }
    replacements.sort((left, right) => right.start - left.start);
    for (const patch of replacements) replace(patch, patch.value);
    const contact = edits.get("contact")!;
    if (changes.contact?.trim() && changes.contact.trim() !== fields.find(({ key }) => key === "contact")?.value) {
      unwrapLinks(updated[paragraphs.indexOf(contact.paragraph)]);
    }

    output.file(DOCUMENT, new XMLSerializer().serializeToString(revised));
    return output.generateAsync({ type: "blob", mimeType: WORD_FLYER_TYPE, compression: "DEFLATE" });
  }

  return { startDate, fields, changedDays, revise };
}
