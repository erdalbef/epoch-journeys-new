import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { applyFlyerCondensation, buildGloryToursFlyer, condenseGloryItinerary } from "./buildGloryToursFlyer";
import { flyerFilename, flyerRequestTour, flyerSourceDraft, flyerTravelDates, tourFlyerSchema } from "./tourFlyerDraft";

const itinerary = "### **Day 1, May 7, 2027 — Sarajevo**\nArrive and meet the group.\n\nDay 2, May 8, 2027 — Kotor\nVisit Our Lady of the Rocks & celebrate Mass.";
const source = { title: "Balkans Pilgrimage", destinations: "Sarajevo, Kotor", itinerary, inclusions: "Coach transfers", photos: [] };
const draft = {
  ...flyerSourceDraft(source),
  priest: "Fr. Example",
  groupLeader: "Example & Co",
  groupLeaderContact: "group@example.org",
  price: "$4,100 per person",
  deposit: "$500 upon registration",
  paymentSchedule: "Second payment $1,000 on January 5\nBalance $2,600 on March 5",
};

describe("Glory Tours flyer", () => {
  it("routes flyer requests and preloads only sourced tour information", () => {
    expect(flyerRequestTour("Please prepare a flyer for Balkans Pilgrimage.")).toBe("Balkans Pilgrimage");
    expect(flyerRequestTour("Review the flyer for Balkans Pilgrimage")).toBeNull();
    expect(flyerFilename(source.title)).toBe("balkans-pilgrimage-glory-tours-flyer.docx");
    expect(draft.travelDates).toMatch(/May.*7.*8.*2027/);
    expect(tourFlyerSchema.safeParse(flyerSourceDraft(source)).success).toBe(false);
  });

  it("keeps the Word design and replaces the sample itinerary, names, payments and banner", async () => {
    const template = await JSZip.loadAsync(await readFile("src/lib/epoch-ai/templates/glory-tours-flyer.docx"));
    const sampleBanner = await template.file("word/media/image1.jpg")!.async("uint8array");
    const output = await JSZip.loadAsync(await buildGloryToursFlyer(draft, sampleBanner));
    const xml = await output.file("word/document.xml")!.async("string");

    expect(xml).toContain("Day 1, May 7, 2027 — Sarajevo");
    expect(xml).toContain("Day 2, May 8, 2027 — Kotor");
    expect(xml).toContain("Visit Our Lady of the Rocks &amp; celebrate Mass.");
    expect(xml).toContain("FR. EXAMPLE");
    expect(xml.match(/Example &amp; Co/g)).toHaveLength(2);
    expect(xml).toContain("group@example.org");
    expect(xml).toContain("$4,100 per person");
    expect(xml).toContain("May 7 – 8, 2027 (1 night / 2 days)");
    expect(flyerTravelDates({ ...draft, travelDates: "May 7–19, 2027 (13 days / 12 nights)" }))
      .toBe("May 7 – 19, 2027 (12 nights / 13 days)");
    expect(xml).toContain("Balance $2,600 on March 5");
    expect(xml).toContain("TERMS AND CONDITIONS");
    expect(xml).toContain("w:pageBreakBefore");
    expect(xml).not.toMatch(/\{\{|Stockholm|GENIA|Genia|\$5,999|2,839/);
    expect(await output.file("word/styles.xml")!.async("string"))
      .toBe(await template.file("word/styles.xml")!.async("string"));
    expect(await output.file("word/media/image1.jpg")!.async("uint8array")).toEqual(sampleBanner);
  });

  it("places linked credits below the registration form and keeps the exclusions separate", async () => {
    const template = await JSZip.loadAsync(await readFile("src/lib/epoch-ai/templates/glory-tours-flyer.docx"));
    const banner = await template.file("word/media/image1.jpg")!.async("uint8array");
    const output = await JSZip.loadAsync(await buildGloryToursFlyer({ ...draft, exclusions: "Lunches and gratuities." }, banner, [
      { panel: 2, author: "Photographer & Co.", commonsPageId: 12345 },
    ]));
    const xml = await output.file("word/document.xml")!.async("string");
    const relationships = await output.file("word/_rels/document.xml.rels")!.async("string");
    expect(xml.indexOf("Photo credits")).toBeGreaterThan(xml.lastIndexOf("</w:tbl>"));
    expect(xml).toContain("TOUR PRICE INCLUDES:");
    expect(xml).toContain("NOT INCLUDED:");
    for (const label of ["May 7 – 8, 2027", "TOUR PRICE INCLUDES:", "NOT INCLUDED:"]) {
      const labelRun = xml.match(/<w:r>[^]*?<\/w:r>/g)?.find((run) => run.includes(label));
      expect(labelRun).toContain('w:highlight w:val="yellow"');
    }
    expect(xml).toContain("Lunches and gratuities.");
    expect(xml).toContain("2. Photographer &amp; Co.");
    expect(xml).toContain('r:id="rIdFlyerPhoto2"');
    expect(relationships).toContain("https://commons.wikimedia.org/?curid=12345");
    expect(relationships).toContain("https://creativecommons.org/licenses/by/4.0/");
    expect(await output.file("word/media/image1.jpg")!.async("uint8array")).toEqual(banner);
  });

  it("refuses an overfilled layout and rejects descriptions that drop Mass or invent stops", async () => {
    const longItinerary = `Day 1, May 7, 2027 — Sarajevo\n${"Visit the cathedral and explore the old town. ".repeat(270)}`;
    await expect(buildGloryToursFlyer({ ...draft, itinerary: longItinerary }, new Uint8Array())).rejects.toMatchObject({
      canShortenItinerary: true,
    });
    const original = "Day 1, May 7, 2027 — Kotor\nCelebrate Mass in Kotor in the historic cathedral. Dinner and overnight in Kotor.";
    expect(applyFlyerCondensation(original, ["Celebrate Mass in Rome. Dinner and overnight in Kotor."])).toBeNull();
    expect(applyFlyerCondensation(original, ["Celebrate Mass in Kotor. Dinner in Kotor."])).toBeNull();
    expect(applyFlyerCondensation(original, ["Celebrate Mass in Kotor cathedral. Dinner and overnight in Kotor."]))
      .toBe("Day 1, May 7, 2027 — Kotor\nCelebrate Mass in Kotor cathedral. Dinner and overnight in Kotor.");
  });

  it("checks an itinerary shortened by the AI provider against the two-page layout", async () => {
    const heading = "Day 1, May 7, 2027 — Kotor";
    const essential = "Celebrate Mass in Kotor cathedral. Dinner and overnight in Kotor.";
    const original = `${heading}\nCelebrate Mass in the historic Kotor cathedral. Dinner and overnight in Kotor. ${"time for prayer and reflection. ".repeat(380)}`;
    vi.stubEnv("OPENAI_API_KEY", "fixture-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ bodies: [essential] }) }] }],
    })));
    try {
      const shortened = await condenseGloryItinerary(original, new AbortController().signal);
      expect(shortened).toBe(`${heading}\n${essential}`);
      const template = await JSZip.loadAsync(await readFile("src/lib/epoch-ai/templates/glory-tours-flyer.docx"));
      const banner = await template.file("word/media/image1.jpg")!.async("uint8array");
      await expect(buildGloryToursFlyer({ ...draft, itinerary: original }, banner)).rejects.toMatchObject({
        canShortenItinerary: true,
      });
      const document = await JSZip.loadAsync(await buildGloryToursFlyer({ ...draft, itinerary: shortened! }, banner));
      const xml = await document.file("word/document.xml")!.async("string");
      expect(xml).toContain(essential);
      expect(xml).toContain("$4,100 per person");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
