import { join, sep } from "node:path";

import type { TextItem } from "pdfjs-dist/types/src/display/api";

import { DocumentConversionError } from "./conversionFormats";

type Fragment = { x: number; y: number; end: number; height: number; text: string; spaceBefore: boolean; spaceAfter: boolean };

const MAX_PAGES = 80;
const MAX_CHARACTERS = 180_000;
const MAX_CELLS = 15_000;

function pageRows(items: TextItem[]): string[][] {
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

export async function readPdfTextRows(data: Uint8Array, maxPages = MAX_PAGES): Promise<string[][][]> {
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
    cMapUrl: join(assets, "cmaps") + sep,
    cMapPacked: true,
    standardFontDataUrl: join(assets, "standard_fonts") + sep,
    useWasm: false,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
  });

  try {
    const pdf = await task.promise;
    if (pdf.numPages > maxPages) {
      throw new DocumentConversionError(`This PDF has ${pdf.numPages} pages. The limit is ${maxPages} pages.`);
    }
    const pages = [];
    let characters = 0;
    let cells = 0;
    const unreadablePages = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      try {
        const { items } = await page.getTextContent();
        const textItems = items.filter((item): item is TextItem => "str" in item);
        const rawText = textItems.map((item) => item.str).join("");
        const badCharacters = rawText.match(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f\ufffd]/g)?.length ?? 0;
        if (!rawText.trim() || badCharacters > rawText.length * 0.02) unreadablePages.push(number);
        characters += rawText.length;
        if (characters > MAX_CHARACTERS) throw new DocumentConversionError("The PDF contains too much text to convert in one request.");
        const rows = pageRows(textItems);
        cells += rows.reduce((total, row) => total + row.length, 0);
        if (cells > MAX_CELLS) throw new DocumentConversionError("The PDF contains too many text cells. Convert fewer pages at a time.");
        pages.push(rows);
      } finally {
        page.cleanup();
      }
    }
    if (unreadablePages.length) {
      throw new DocumentConversionError(`PDF page(s) ${unreadablePages.join(", ")} have no usable text. Run OCR or export a text-readable PDF, then try again.`);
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
