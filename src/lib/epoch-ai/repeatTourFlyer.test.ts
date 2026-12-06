import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import { expect, it } from "vitest";
import { buildGloryToursFlyer } from "./buildGloryToursFlyer";
import { openRepeatTourFlyer } from "./repeatTourFlyer";
import { flyerSourceDraft } from "./tourFlyerDraft";

it("opens a generated flyer, updates explicit details and dates, and preserves other Word parts", async () => {
  const itinerary = "Day 1, May 7, 2027, Friday – Sarajevo\nArrive.\n\nDay 2, May 8, 2027 – Saturday Kotor\nVisit the cathedral.";
  const draft = {
    ...flyerSourceDraft({ title: "Balkans", itinerary, destinations: "Sarajevo, Kotor", inclusions: "Coach", photos: [] }),
    priest: "Fr. Original",
    groupLeader: "Group contact",
    groupLeaderContact: "group@example.org",
    price: "$3,500",
    deposit: "$500 upon registration",
    earlyDiscount: "Early registration discount $100 by February 2",
    paymentSchedule: "Second payment $1,000 on March 5\nBalance $2,000 on April 6",
  };
  const template = await JSZip.loadAsync(await readFile("src/lib/epoch-ai/templates/glory-tours-flyer.docx"));
  const banner = await template.file("word/media/image1.jpg")!.async("uint8array");
  const original = await buildGloryToursFlyer(draft, banner);
  const flyer = await openRepeatTourFlyer(new Uint8Array(original).buffer);
  expect(flyer.changedDays(itinerary)).toEqual([]);
  expect(flyer.changedDays(itinerary.replace("cathedral", "shrine"))).toEqual(["Day 2 has different itinerary text."]);
  const revised = await flyer.revise("2028-12-31", { priest: "Fr. New", price: "$4,500", contact: "New & Co", attention: "New & Co" });
  const bytes = await revised.arrayBuffer();
  const before = await JSZip.loadAsync(original);
  const after = await JSZip.loadAsync(bytes);
  expect(Object.keys(after.files).sort()).toEqual(Object.keys(before.files).sort());
  for (const [name, entry] of Object.entries(before.files)) {
    if (!entry.dir && name !== "word/document.xml") {
      expect(await after.file(name)!.async("uint8array")).toEqual(await entry.async("uint8array"));
    }
  }
  const updated = await openRepeatTourFlyer(bytes);
  expect(updated.startDate).toBe("2028-12-31");
  expect(updated.fields).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: "priest", value: "Fr. New" }),
    expect.objectContaining({ key: "price", value: "$4,500" }),
    expect.objectContaining({ key: "contact", value: "New & Co" }),
    expect.objectContaining({ key: "attention", value: "New & Co" }),
    expect.objectContaining({ key: "balance", value: "Balance $2,000 on April 6" }),
  ]));
  const xml = await after.file("word/document.xml")!.async("string");
  expect(xml).toContain("December 31, 2028 – January 1, 2029");
  expect(xml).toContain("Day 1, December 31, 2028, Sunday – Sarajevo");
  expect(xml).toContain("Day 2, January 1, 2029 – Monday Kotor");
});
