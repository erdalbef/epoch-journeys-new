import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { buildImportPreview } from "./importPreview";
import { reviewRows, openSample } from "./batchReview";

const sample = (name: string, text = "%PDF-one") => new File([text], name);
async function inspect(...files: File[]) {
  return reviewRows(await buildImportPreview(files), files);
}
async function archive(text: string) {
  const zip = new JSZip();
  zip.file("Proof/D1.pdf", text);
  zip.file("Proof/D2.csv", "1,2,3");
  return new File([await zip.generateAsync({type: "arraybuffer", compression: "DEFLATE"})], "proof.zip");
}

describe("local batch review", () => {
  it("preserves both proof codes and blocks duplicates and spreadsheets", async () => {
    const rows = await inspect(sample("D1.pdf"),sample("P2.pdf"),sample("bank.csv","a,b"));
    expect(rows.map(i=>i.row.proofCode)).toEqual(["D1","P2",""]);
    expect(rows.filter(i=>!i.reason)).toHaveLength(1);
    for (const i of rows.filter(i=>i.reason)) await expect(openSample(i)).rejects.toThrow();
  });
  it("distinguishes same-named, same-size originals by content", async () => {
    const [one,two] = await inspect(sample("a.pdf"),sample("a.pdf","%PDF-two"));
    expect(one.key).not.toEqual(two.key);
    expect(await (await openSample(two)).text()).toBe("%PDF-two");
  });
  it("refuses replacement bytes even when the name and size match", async () => {
    const [item] = await inspect(sample("a.pdf"));
    await expect(openSample({...item,candidates:[sample("a.pdf","%PDF-two")]})).rejects.toThrow(/changed/);
  });
  it("blocks all review when inspection is incomplete", async () => {
    const [item] = await inspect(sample("one.pdf"),sample("broken.zip"));
    expect(item.reason).toMatch(/errors/);
    await expect(openSample(item)).rejects.toThrow();
  });
  it("keeps the pilot limit inclusive and prevents oversized documents", async () => {
    const n = 4 * 1024 * 1024;
    const [a,b] = await inspect(new File([new ArrayBuffer(n)],"a.jpg"), new File([new ArrayBuffer(n+1)],"b.pdf"));
    expect(a.reason).toBe("");
    await expect(openSample(b)).rejects.toThrow();
  });
  it("returns the reviewed entry alone and detects archive substitution", async () => {
    const [item] = await inspect(await archive("%PDF-one"));
    const file = await openSample(item);
    expect([file.name, await file.text()]).toEqual(["D1.pdf","%PDF-one"]);
    await expect(openSample({...item,candidates:[await archive("%PDF-two")]})).rejects.toThrow(/changed/);
  });
  it("withholds ambiguous same-named ZIPs", async () => {
    const rows = await inspect(await archive("%PDF-one"),await archive("%PDF-two"));
    expect(rows.every(i=>i.reason)).toBe(true);
    await expect(openSample(rows[0])).rejects.toThrow();
  });
  it("requires an available original and supported format", async () => {
    const f = sample("sample.pdf");
    const [missing] = reviewRows(await buildImportPreview([f]),[]);
    const [other] = await inspect(sample("sample.exe"));
    for (const i of [missing,other]) await expect(openSample(i)).rejects.toThrow();
  });
});
