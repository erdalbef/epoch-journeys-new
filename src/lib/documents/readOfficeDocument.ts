import { crc32 } from "node:zlib";
import { DOMParser, type Element } from "@xmldom/xmldom";
import { read, utils, type CellObject } from "xlsx";
import { fromBufferPromise } from "yauzl";

import { DocumentConversionError } from "./conversionFormats";

export type DocumentBlock = { text: string } | { rows: string[][] };
export type DocumentSection = { title?: string; blocks: DocumentBlock[] };

const MAX_EXPANDED_BYTES = 24 * 1024 * 1024;
const MAX_ENTRIES = 500;
const MAX_CELLS = 15_000;
const MAX_TEXT = 180_000;
const WORD_NAMESPACE = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

export async function readOfficeArchive(
  data: Uint8Array,
  documentEntry?: string,
) {
  const zip = await fromBufferPromise(Buffer.from(data), {
    validateEntrySizes: true,
    strictFileNames: true,
  });

  try {
    if (!Number.isSafeInteger(zip.entryCount) ||
        zip.entryCount < 0 ||
        zip.entryCount > MAX_ENTRIES) {
      throw new DocumentConversionError(
        "The Office file contains too many parts."
      );
    }

    let declaredBytes = 0;
    let actualBytes = 0;
    let entryCount = 0;
    let documentXml: string | undefined;
    const names = new Set<string>();

    for await (const entry of zip.eachEntry()) {
      entryCount += 1;

      if (entryCount > MAX_ENTRIES ||
          !Number.isSafeInteger(entry.uncompressedSize) ||
          entry.uncompressedSize < 0 ||
          names.has(entry.fileName)) {
        throw new DocumentConversionError(
          "The Office archive contains invalid parts."
        );
      }

      declaredBytes += entry.uncompressedSize;

      if (declaredBytes > MAX_EXPANDED_BYTES) {
        throw new DocumentConversionError(
          "The expanded Office file is too large."
        );
      }

      names.add(entry.fileName);

      if (entry.fileName.endsWith("/")) {
        if (entry.uncompressedSize !== 0) {
          throw new DocumentConversionError(
            "The Office archive contains an invalid directory."
          );
        }
      }

      const capture = entry.fileName === documentEntry;
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      let entryBytes = 0;
      let entryCrc = 0;

      for await (const chunk of stream) {
        const bytes = Buffer.from(chunk);
        entryBytes += bytes.length;
        actualBytes += bytes.length;
        entryCrc = crc32(bytes, entryCrc);

        if (entryBytes > entry.uncompressedSize ||
            actualBytes > MAX_EXPANDED_BYTES) {
          throw new DocumentConversionError(
            "The expanded Office file exceeds its safety limit."
          );
        }

        if (capture) chunks.push(bytes);
      }

      if (entryBytes !== entry.uncompressedSize) {
        throw new DocumentConversionError(
          "The Office archive contains an invalid part size."
        );
      }

      if ((entryCrc >>> 0) !== (entry.crc32 >>> 0)) {
        throw new DocumentConversionError(
          "The Office archive contains a corrupted part."
        );
      }

      if (capture) {
        documentXml = Buffer.concat(chunks).toString("utf8");
      }
    }

    if (entryCount !== zip.entryCount) {
      throw new DocumentConversionError(
        "The Office archive contains an invalid part count."
      );
    }

    return { names, documentXml };
  } finally {
    zip.close();
  }
}

function children(node: Element, name?: string) {
  return Array.from(node.childNodes).filter((child): child is Element =>
    child.nodeType === 1 && (child as Element).namespaceURI === WORD_NAMESPACE &&
    (!name || (child as Element).localName === name),
  );
}

function wordText(node: Element): string {
  return Array.from(node.childNodes).map((child): string => {
    if (child.nodeType !== 1) return "";
    const element = child as Element;
    if (element.namespaceURI !== WORD_NAMESPACE || element.localName === "del") return "";
    if (element.localName === "t") return element.textContent ?? "";
    if (element.localName === "tab") return "\t";
    if (element.localName === "br" || element.localName === "cr") return "\n";
    return wordText(element);
  }).join("");
}

export async function readWordDocument(data: Uint8Array): Promise<DocumentSection[]> {
  const { documentXml } = await readOfficeArchive(data, "word/document.xml");
  if (!documentXml || /<!DOCTYPE/i.test(documentXml)) {
    throw new DocumentConversionError("A valid Word .docx document is required.");
  }

  const xml = new DOMParser({ onError: (level) => {
    if (level !== "warning") throw new DocumentConversionError("The Word document contains invalid XML.");
  } }).parseFromString(documentXml, "application/xml");
  const body = xml.getElementsByTagNameNS(WORD_NAMESPACE, "body").item(0);
  if (!body) throw new DocumentConversionError("The Word document has no readable body.");
  const blocks: DocumentBlock[] = [];
  for (const item of children(body)) {
    if (item.localName === "p") {
      blocks.push({ text: wordText(item) });
    } else if (item.localName === "tbl") {
      blocks.push({ rows: children(item, "tr").map((row) =>
        children(row, "tc").map((cell) => children(cell, "p").map(wordText).join("\n")),
      ) });
    }
  }
  checkOfficeContent(blocks);
  return [{ blocks }];
}

function formattedCell(cell?: CellObject) {
  if (!cell) return "";
  if (cell.f && cell.v == null) return `=${cell.f}`;
  return utils.format_cell(cell);
}

export async function readExcelDocument(data: Uint8Array, legacy: boolean): Promise<DocumentSection[]> {
  if (legacy) {
    if (Buffer.from(data.subarray(0, 8)).toString("hex") !== "d0cf11e0a1b11ae1") {
      throw new DocumentConversionError("A valid Excel .xls workbook is required.");
    }
  } else {
    const { names } = await readOfficeArchive(data);
    if (!names.has("xl/workbook.xml")) throw new DocumentConversionError("A valid Excel .xlsx workbook is required.");
  }

  const workbook = read(data, { type: "array", cellHTML: false, bookVBA: false, sheetRows: MAX_CELLS + 1 });
  let cellCount = 0;
  const sections = workbook.SheetNames.flatMap((title, sheetIndex): DocumentSection[] => {
    if (workbook.Workbook?.Sheets?.[sheetIndex]?.Hidden) return [];
    const sheet = workbook.Sheets[title];
    const rangeRef = sheet["!fullref"] ?? sheet["!ref"];
    if (!rangeRef) return [];
    const { s, e } = utils.decode_range(rangeRef);
    const area = (e.r - s.r + 1) * (e.c - s.c + 1);
    cellCount += area;
    if (!Number.isSafeInteger(area) || area < 1 || cellCount > MAX_CELLS) {
      throw new DocumentConversionError(`The workbook exceeds ${MAX_CELLS.toLocaleString("en-GB")} cells. Convert a smaller range.`);
    }
    // Repeat the sheet heading over column groups so wide workbooks remain readable.
    const sections: DocumentSection[] = [];
    for (let start = s.c; start <= e.c; start += 8) {
      const end = Math.min(e.c, start + 7);
      const rows = [];
      for (let r = s.r; r <= e.r; r += 1) {
        const row = [];
        for (let c = start; c <= end; c += 1) row.push(formattedCell(sheet[utils.encode_cell({ r, c })]));
        rows.push(row);
      }
      const heading = e.c - s.c < 8 ? title : `${title} (${utils.encode_col(start)}–${utils.encode_col(end)})`;
      sections.push({ title: heading, blocks: [{ rows }] });
    }
    return sections;
  });
  checkOfficeContent(sections.flatMap(({ blocks }) => blocks));
  return sections;
}

function checkOfficeContent(blocks: DocumentBlock[]) {
  const text = blocks.flatMap((block) => "text" in block ? [block.text] : block.rows.flat());
  const length = text.reduce((total, value) => total + value.length, 0);
  if (!text.some((value) => value.trim())) {
    throw new DocumentConversionError("The Office document contains no readable text or cells.");
  }
  if (length > MAX_TEXT || text.length > MAX_CELLS) {
    throw new DocumentConversionError("The Office document contains too much content to convert in one request.");
  }
}
