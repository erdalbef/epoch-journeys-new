import JSZip from "jszip";
import { write, utils } from "xlsx";
import { describe, expect, it, vi } from "vitest";
import { readOfficeArchive, readWordDocument } from "./readOfficeDocument";
import { readAiAttachment } from "@/lib/epoch-ai/documentText";

vi.mock("server-only", () => ({}));

const wordXml =
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  '<w:body><w:p><w:r><w:t>Fictional supplier invoice</w:t></w:r></w:p></w:body>' +
  '</w:document>';

function uploaded(name: string, bytes: Uint8Array) {
  return new File([new Uint8Array(bytes)], name);
}

async function archive(zip: JSZip) {
  return zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
  });
}

describe("Office archive security", () => {
  it("preserves normal Word document reading", async () => {
    const zip = new JSZip();
    zip.file("word/document.xml", wordXml);
    const bytes = await archive(zip);

    const sections = await readWordDocument(bytes);
    expect(sections[0].blocks).toContainEqual({
      text: "Fictional supplier invoice",
    });

    const result = await readAiAttachment(uploaded("sample.docx", bytes));
    expect(result.content).toContain("Fictional supplier invoice");
  });

  it("preserves normal Excel attachment reading", async () => {
    const workbook = utils.book_new();

    utils.book_append_sheet(
      workbook,
      utils.aoa_to_sheet([["Supplier", "Amount"], ["Example Hotel", 1100]]),
      "Invoices",
    );

    const bytes = write(workbook, {
      type: "buffer",
      bookType: "xlsx",
    }) as Buffer;

    const result = await readAiAttachment(uploaded("sample.xlsx", bytes));
    expect(result.content).toContain("Example Hotel");
    expect(result.content).toContain("1100");
  });

  it("rejects an archive exceeding the expanded size limit", async () => {
    const zip = new JSZip();

    zip.file("word/document.xml", wordXml);
    zip.file("xl/workbook.xml", "<workbook/>");
    zip.file("oversized.dat", Buffer.alloc(24 * 1024 * 1024 + 1));

    const bytes = await archive(zip);

    await expect(readWordDocument(bytes)).rejects.toThrow();
    await expect(readAiAttachment(uploaded("sample.docx", bytes)))
      .rejects.toThrow();

    await expect(readAiAttachment(uploaded("sample.xlsx", bytes)))
      .rejects.toThrow();
  });

  it("rejects archives containing too many entries", async () => {
    const zip = new JSZip();

    for (let i = 0; i < 501; i++) {
      zip.file("part-" + i + ".txt", "fixture");
    }

    await expect(readOfficeArchive(await archive(zip)))
      .rejects.toThrow("too many parts");
  });

  it("rejects unsafe archive paths", async () => {
    const zip = new JSZip();
    zip.file("../outside.xml", "fictional test content", {
      createFolders: false,
    });

    await expect(readOfficeArchive(await archive(zip)))
      .rejects.toThrow();
  });

  it("rejects Word documents containing a DOCTYPE", async () => {
    const zip = new JSZip();

    zip.file("word/document.xml", "<!DOCTYPE document>" + wordXml);

    const bytes = await archive(zip);

    await expect(readWordDocument(bytes)).rejects.toThrow();
    await expect(readAiAttachment(uploaded("sample.docx", bytes)))
      .rejects.toThrow();
  });

  it("rejects a renamed archive that is not an Excel workbook", async () => {
    const zip = new JSZip();
    zip.file("sample.txt", "Fictional content");

    await expect(
      readAiAttachment(uploaded("sample.xlsx", await archive(zip)))
    ).rejects.toThrow("valid Excel workbook");
  });

  it("preserves plain text attachment processing", async () => {
    const result = await readAiAttachment(
      uploaded("sample.txt", Buffer.from("Fictional invoice EUR 1100"))
    );

    expect(result.content).toBe("Fictional invoice EUR 1100");
  });
});


describe("Archive integrity checks", () => {
  it("rejects a corrupted archive checksum", async () => {
    const zip = new JSZip();
    zip.file("sample.txt", "Fictional invoice");
    const bytes = Buffer.from(await archive(zip));

    const central = bytes.indexOf(
      Buffer.from("504b0102", "hex")
    );

    expect(central).toBeGreaterThan(0);

    const checksum = bytes.readUInt32LE(central + 16);
    bytes.writeUInt32LE((checksum ^ 1) >>> 0, central + 16);

    await expect(readOfficeArchive(bytes)).rejects.toThrow(
      "corrupted part"
    );
  });

  it("rejects duplicate archive entry names", async () => {
    const zip = new JSZip();
    zip.file("one.txt", "First fictional entry");
    zip.file("two.txt", "Second fictional entry");

    const bytes = Buffer.from(await archive(zip));
    const oldName = Buffer.from("two.txt");
    const newName = Buffer.from("one.txt");

    let offset = 0;
    let replacements = 0;

    while ((offset = bytes.indexOf(oldName, offset)) !== -1) {
      newName.copy(bytes, offset);
      replacements++;
      offset += oldName.length;
    }

    expect(replacements).toBe(2);
    await expect(readOfficeArchive(bytes)).rejects.toThrow();
  });

  it("rejects an incorrect declared uncompressed size", async () => {
    const zip = new JSZip();
    zip.file("sample.txt", "Fictional invoice amount EUR 1100");

    const bytes = Buffer.from(await archive(zip));

    const local = bytes.indexOf(
      Buffer.from("504b0304", "hex")
    );

    const central = bytes.indexOf(
      Buffer.from("504b0102", "hex")
    );

    expect(local).toBe(0);
    expect(central).toBeGreaterThan(0);

    bytes.writeUInt32LE(1, local + 22);
    bytes.writeUInt32LE(1, central + 24);

    await expect(readOfficeArchive(bytes)).rejects.toThrow();
  });
});
