import { readFile } from "node:fs/promises";
import path from "node:path";
import { DOMParser, XMLSerializer, type Element } from "@xmldom/xmldom";
import JSZip from "jszip";
import { flyerItinerary, type TourFlyerDraft } from "./tourFlyerDraft";

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WORD_2010 = "http://schemas.microsoft.com/office/word/2010/wordml";
const WORD_DOCUMENT = "word/document.xml";
const BANNER_IMAGE = "word/media/image1.jpg";
const TEMPLATE_PATH = path.join(process.cwd(), "src/lib/epoch-ai/templates/glory-tours-flyer.docx");

function fillText(paragraph: Element, token: string, value: string) {
  const text = paragraph.getElementsByTagNameNS(WORD, "t")[0];
  if (!text || text.textContent !== token) throw new Error("Unexpected flyer paragraph.");
  paragraph.removeAttributeNS(WORD_2010, "paraId");
  paragraph.removeAttributeNS(WORD_2010, "textId");
  text.textContent = value;
  text.setAttribute("xml:space", "preserve");
}

export async function buildGloryToursFlyer(draft: TourFlyerDraft, banner: Uint8Array) {
  const zip = await JSZip.loadAsync(await readFile(TEMPLATE_PATH));
  const xml = await zip.file(WORD_DOCUMENT)?.async("string");
  if (!xml || !zip.file(BANNER_IMAGE)) throw new Error("Glory Tours template is incomplete.");

  const document = new DOMParser().parseFromString(xml, "application/xml");
  const paragraphs = Array.from(document.getElementsByTagNameNS(WORD, "p"));
  const templateRuns = Array.from(document.getElementsByTagNameNS(WORD, "t"));
  function marker(token: string) {
    const paragraph = paragraphs.find((p) => p.textContent === token);
    if (!paragraph) throw new Error("Glory Tours template is missing a field.");
    return paragraph;
  }

  const heading = marker("{{DAY_HEADING}}");
  const body = marker("{{DAY_BODY}}");
  const paymentLine = marker("{{PAYMENT_LINE}}");
  const itineraryParent = heading.parentNode;
  const paymentParent = paymentLine.parentNode;
  if (!itineraryParent || !paymentParent) throw new Error("Glory Tours template has invalid sections.");

  for (const entry of flyerItinerary(draft.itinerary)) {
    if (entry.heading) {
      const paragraph = heading.cloneNode(true) as Element;
      fillText(paragraph, "{{DAY_HEADING}}", entry.heading);
      itineraryParent.insertBefore(paragraph, heading);
    }
    if (entry.body) {
      const paragraph = body.cloneNode(true) as Element;
      fillText(paragraph, "{{DAY_BODY}}", entry.body.replace(/\s*\r?\n\s*/g, " "));
      itineraryParent.insertBefore(paragraph, heading);
    }
  }
  itineraryParent.removeChild(heading);
  itineraryParent.removeChild(body);

  for (const line of draft.paymentSchedule.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) {
    const paragraph = paymentLine.cloneNode(true) as Element;
    fillText(paragraph, "{{PAYMENT_LINE}}", line);
    paymentParent.insertBefore(paragraph, paymentLine);
  }
  paymentParent.removeChild(paymentLine);

  if (!draft.deposit) {
    const deposit = marker("{{DEPOSIT}}");
    // The next paragraph is the standard instruction for enclosing a deposit.
    const instruction = deposit.nextSibling;
    if (instruction?.nodeType === 1 && instruction.textContent?.includes("WITH YOUR DEPOSIT")) {
      instruction.parentNode?.removeChild(instruction);
    }
    deposit.parentNode?.removeChild(deposit);
  }

  const values: Record<string, string> = {
    TITLE: draft.title.toUpperCase(),
    DESTINATIONS: draft.destinations,
    PRIEST: draft.priest.toUpperCase(),
    PRICE: draft.price,
    PRICE_NOTE: draft.priceNote ? ` ${draft.priceNote}` : "",
    EARLY_DISCOUNT: draft.earlyDiscount ? ` ${draft.earlyDiscount}` : "",
    TRAVEL_DATES: draft.travelDates,
    INCLUSIONS: draft.inclusions,
    LEADER: draft.groupLeader,
    LEADER_CONTACT: draft.groupLeaderContact ? `   ${draft.groupLeaderContact}` : "",
    REGISTRATION_TITLE: `${draft.title} – ${draft.travelDates} – ${draft.priest}`,
    SINGLE_SUPPLEMENT: draft.singleSupplement ? `With Extra Charge Of ${draft.singleSupplement}` : "",
    DEPOSIT: draft.deposit,
  };

  const repeatedMarkers = new Set(["{{DAY_HEADING}}", "{{DAY_BODY}}", "{{PAYMENT_LINE}}"]);
  for (const run of templateRuns) {
    if (repeatedMarkers.has(run.textContent ?? "")) continue;
    run.textContent = (run.textContent ?? "").replace(/\{\{([A-Z_]+)\}\}/g, (_, key) => {
      if (!Object.hasOwn(values, key)) throw new Error("Glory Tours template has an unrecognized field.");
      return values[key];
    });
  }

  zip.file(WORD_DOCUMENT, new XMLSerializer().serializeToString(document));
  zip.file(BANNER_IMAGE, banner);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
