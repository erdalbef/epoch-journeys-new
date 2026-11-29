import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { read, utils, write } from "xlsx";
import { describe, expect, it, vi } from "vitest";

import { convertDocument } from "./convertDocument";
import { readPdfTextRows } from "./pdfTextRows";
import { readWordDocument } from "./readOfficeDocument";

vi.mock("server-only", () => ({}));

async function tablePdf() {
  const document = await PDFDocument.create();
  const page = document.addPage();
  const font = await document.embedFont(StandardFonts.Helvetica);
  page.drawText("Supplier", { x: 60, y: 710, font, size: 12 });
  page.drawText("Total", { x: 310, y: 710, font, size: 12 });
  page.drawText("Adobe", { x: 60, y: 690, font, size: 12 });
  page.drawText("19.99 EUR", { x: 310, y: 690, font, size: 12 });
  return document.save();
}

describe("document conversion", () => {
  it("creates editable Word content from a PDF and exports that Word file as a readable PDF", async () => {
    const word = await convertDocument(await tablePdf(), "pdf", "docx");
    const [section] = await readWordDocument(word);
    expect(section.blocks).toContainEqual({ rows: [["Adobe", "19.99 EUR"]] });

    const pdf = await convertDocument(word, "docx", "pdf");
    expect((await readPdfTextRows(pdf)).flat(2).join(" ")).toContain("19.99 EUR");
  });

  it("exports PDF cells to Excel and includes every workbook sheet in the PDF", async () => {
    const xlsx = await convertDocument(await tablePdf(), "pdf", "xlsx");
    const workbook = read(xlsx, { type: "buffer" });
    expect(utils.sheet_to_json(workbook.Sheets["Page 1"], { header: 1 })).toEqual([
      ["Supplier", "Total"], ["Adobe", "19.99 EUR"],
    ]);

    utils.book_append_sheet(workbook, utils.aoa_to_sheet([["Поддръжка", "€99.20"]]), "September");
    const officeFile = write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const pdf = await convertDocument(officeFile, "xlsx", "pdf");
    const pages = await readPdfTextRows(pdf);
    expect(pages).toHaveLength(2);
    expect(pages.flat(2).join(" ")).toContain("Поддръжка");
    expect(pages.flat(2).join(" ")).toContain("€99.20");
  });

  it("converts the original bank-style XLS workbook format", async () => {
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, utils.aoa_to_sheet([["Adobe", 19.99]]), "September movements");
    const xls = write(workbook, { type: "buffer", bookType: "xls" }) as Buffer;
    const output = await convertDocument(xls, "xls", "pdf");
    expect((await readPdfTextRows(output)).flat(2).join(" ")).toContain("Adobe 19.99");
  });

  it("uses local OCR to extract an amount from a scanned PDF", async () => {
    const canvas = createCanvas(900, 320);
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, 900, 320);
    context.fillStyle = "#000";
    context.font = "50px sans-serif";
    context.fillText("Adobe Invoice", 50, 110);
    context.fillText("Amount: 19.99 EUR", 50, 210);
    const pdf = await PDFDocument.create();
    const image = await pdf.embedPng(canvas.toBuffer("image/png"));
    pdf.addPage([450, 160]).drawImage(image, { x: 0, y: 0, width: 450, height: 160 });

    const xlsx = await convertDocument(await pdf.save(), "pdf", "xlsx");
    const workbook = read(xlsx, { type: "buffer" });
    const rows = utils.sheet_to_json<string[]>(workbook.Sheets["Page 1"], { header: 1 });
    expect(rows.flat().join(" ")).toContain("Adobe Invoice");
    expect(rows.flat().join(" ")).toContain("19.99 EUR");
  }, 15_000);

  it("reports an unreadable PDF instead of generating an empty document", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    await expect(readPdfTextRows(await pdf.save())).rejects.toThrow("no usable text");
  });
});
