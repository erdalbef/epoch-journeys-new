import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { buildImportPreview, extractImportArchiveFile } from "./importPreview";
async function archive(name = "batch.zip") {
  const zip = new JSZip();
  zip.file("Movements/March.csv", "Date,Reference,Debit\n2026-03-01,R01,1.00");
  zip.file("Proofs/P1.pdf", "%PDF-evidence");
  zip.file("copies/March.csv", "Date,Reference,Debit\n2026-03-01,R01,1.00");
  return new File([await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" })], name);
}
describe("existing ZIP inventory and selected entry extraction", () => {
  it("preserves one primary and duplicate with fingerprint and extracts reviewed bytes", async () => {
    const zip = await archive();
    const result = await buildImportPreview([zip]);
    expect(result.errors).toEqual([]);
    expect(result.rows.filter(x => x.status === "duplicate")).toHaveLength(1);
    const row = result.rows.find(x => x.path.endsWith("March.csv") && x.status === "ready")!;
    const file = await extractImportArchiveFile(zip, row.path, row.sha256, 100);
    expect(file.name).toBe("March.csv");
    expect(await file.text()).toContain("2026-03-01,R01,1.00");
  });
  it("rejects changed fingerprints, entries above limit, or unreviewed paths", async () => {
    const zip = await archive();
    const row = (await buildImportPreview([zip])).rows[0];
    await expect(extractImportArchiveFile(zip, row.path, "0".repeat(64), 100)).rejects.toThrow("changed");
    await expect(extractImportArchiveFile(zip, row.path, row.sha256, 1)).rejects.toThrow("too large");
    await expect(extractImportArchiveFile(zip, "../March.csv", row.sha256, 100)).rejects.toThrow("missing");
  });
  it("blocks unsafe paths in archive directory", async () => {
    const zip = new JSZip();
    zip.file("../evil.csv", "Date,Debit\n2026-03-01,1.00", { createFolders: false });
    const file = new File([await zip.generateAsync({ type: "arraybuffer" })], "unsafe.zip");
    const result = await buildImportPreview([file]);
    expect(result.errors.length).toBeGreaterThan(0);
    await expect(extractImportArchiveFile(file, "../evil.csv", "0".repeat(64), 100)).rejects.toThrow();
  });
  it("rejects corrupted archives or invalid selected ZIP extension", async () => {
    const file = new File(["not a zip"], "broken.zip");
    expect((await buildImportPreview([file])).errors.length).toBeGreaterThan(0);
    await expect(extractImportArchiveFile(await archive("batch.pdf"), "Movements/March.csv", "0".repeat(64), 100)).rejects.toThrow("ZIP archive");
  });
});

it("inspects only opted-in bounded manifest metadata without changing general document preview", async () => {
  const zip = new JSZip();
  zip.file("March-Import-Manifest.json", '{"month":"2026-03"}');
  zip.file("Other.json", "{}");
  zip.file("Oversized-Manifest.json", "x".repeat(65 * 1024));
  const file = new File([await zip.generateAsync({ type: "arraybuffer" })], "batch.zip");
  expect((await buildImportPreview([file])).rows.every(r => r.status === "unsupported")).toBe(true);
  const inventory = await buildImportPreview([file], () => {}, { includePackageMetadata:true });
  expect(inventory.rows.find(r => r.path === "March-Import-Manifest.json")).toMatchObject({status:"ready",kind:"Package manifest"});
  expect(inventory.rows.filter(r => r.status === "ready")).toHaveLength(1);
});
