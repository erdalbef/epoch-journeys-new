import { join, sep } from "node:path";

import type { PDFDocumentProxy, TextItem } from "pdfjs-dist/types/src/display/api";

import { DocumentConversionError } from "./conversionFormats";

export type PdfTextToken = Pick<TextItem, "str" | "transform" | "width" | "height">;
type PdfOcr = (pdf: PDFDocumentProxy, pages: number[]) => Promise<Map<number, PdfTextToken[]>>;

type Fragment = { x: number; y: number; end: number; height: number; text: string; spaceBefore: boolean; spaceAfter: boolean };

const MAX_PAGES = 80;
const MAX_CHARACTERS = 180_000;
const MAX_CELLS = 15_000;

function pageRows(items: PdfTextToken[]): string[][] {
  const fragments = items.flatMap(({ str, transform, width, height }) => {
    const text = str.trim();
    const x = transform[4];
    const y = transform[5];
    return text && Number.isFinite(x) && Number.isFinite(y)
      ? [{ x, y, end: x + width, height: Math.abs(height), text, spaceBefore: /^\s/.test(str), spaceAfter: /\s$/.test(str) }]
      : [];
  }).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Fragment[][] = [];
  for (const fragment of fragments) {
    const last = rows.at(-1);
    if (last && Math.abs(last[0].y - fragment.y) <= 3) last.push(fragment);
    else rows.push([fragment]);
  }

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const cells = [row[0].text];
    for (let index = 1; index < row.length; index += 1) {
      const previous = row[index - 1];
      const current = row[index];
      const gap = current.x - previous.end;
      if (gap > Math.max(11, Math.min(previous.height || 10, current.height || 10) * 1.15)) {
        cells.push(current.text);
      } else {
        cells[cells.length - 1] += (gap > 0.8 || previous.spaceAfter || current.spaceBefore ? " " : "") + current.text;
      }
    }
    return cells;
  });
}

export async function readPdfTextRows(
  data: Uint8Array,
  { maxPages = MAX_PAGES, ocr }: { maxPages?: number; ocr?: PdfOcr } = {},
): Promise<string[][][]> {
  if (new TextDecoder().decode(data.subarray(0, 5)) !== "%PDF-") {
    throw new DocumentConversionError("Choose a valid PDF file.");
  }

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const assets = join(process.cwd(), "node_modules", "pdfjs-dist");
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    cMapUrl: (join(assets, "cmaps") + sep).replace(/\\/g, "/"),
    cMapPacked: true,
    standardFontDataUrl: (join(assets, "standard_fonts") + sep).replace(/\\/g, "/"),
    useWasm: false,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });

  try {
    const pdf = await task.promise;
    if (pdf.numPages > maxPages) {
      throw new DocumentConversionError(`This PDF has ${pdf.numPages} pages. The limit is ${maxPages} pages.`);
    }
    const pages: string[][][] = [];
    let characters = 0;
    let cells = 0;
    function storePage(number: number, textItems: PdfTextToken[]) {
      const rows = pageRows(textItems);
      characters += textItems.reduce((total, item) => total + item.str.length, 0);
      cells += rows.reduce((total, row) => total + row.length, 0);
      if (characters > MAX_CHARACTERS || cells > MAX_CELLS) {
        throw new DocumentConversionError("This PDF contains too much text. Convert fewer pages at a time.");
      }
      pages[number - 1] = rows;
    }

    const unreadablePages = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      try {
        const { items } = await page.getTextContent();
        const textItems = items.filter((item): item is TextItem => "str" in item);
        const rawText = textItems.map((item) => item.str).join("");
        const badCharacters = rawText.match(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f\ufffd]/g)?.length ?? 0;
        if (!rawText.trim() || badCharacters > rawText.length * 0.02) unreadablePages.push(number);
        else storePage(number, textItems);
      } finally {
        page.cleanup();
      }
    }

    if (ocr && unreadablePages.length) {
      const recognized = await ocr(pdf, unreadablePages);
      for (const [number, items] of recognized) storePage(number, items);
    }
    const emptyPages = unreadablePages.filter((number) => !pages[number - 1]?.length);
    if (emptyPages.length) {
      throw new DocumentConversionError(`PDF page(s) ${emptyPages.join(", ")} have no usable text. Try a clearer scan or a text-readable PDF.`);
    }
    return pages;
  } catch (error) {
    if (error instanceof DocumentConversionError) throw error;
    if (error instanceof Error && error.name === "PasswordException") {
      throw new DocumentConversionError("Unlock the PDF and try again.");
    }
    throw new DocumentConversionError("The PDF could not be read.");
  } finally {
    await task.destroy();
  }
}
