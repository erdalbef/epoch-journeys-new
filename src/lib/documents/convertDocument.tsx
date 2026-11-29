import "server-only";

import { join } from "node:path";
import {
  Document as PdfDocument, Font, Page, Text, View, renderToBuffer,
} from "@react-pdf/renderer";
import { Document as WordDocument, Packer, Paragraph, Table, TableCell, TableRow, WidthType } from "docx";
import { utils, write } from "xlsx";

import { DocumentConversionError, type ConversionSource, type ConversionTarget } from "./conversionFormats";
import { recognizePdfPages } from "./localPdfOcr";
import { readPdfTextRows } from "./pdfTextRows";
import { readExcelDocument, readWordDocument, type DocumentSection } from "./readOfficeDocument";

const FONT = "EpochConversionNotoSans";
const MARGIN = 36;
const ROW_STYLE = { flexDirection: "row", borderTop: 0.5, borderColor: "#cbd5e1" } as const;
let registered = false;

async function officePdf(sections: DocumentSection[], landscape: boolean) {
  if (!registered) {
    Font.register({ family: FONT, src: join(process.cwd(), "public", "fonts", "NotoSans-Regular.ttf") });
    registered = true;
  }
  return renderToBuffer(
    <PdfDocument>
      {sections.map(({ title, blocks }, sectionIndex) => (
        <Page key={sectionIndex} size="A4" orientation={landscape ? "landscape" : "portrait"}
          style={{ fontFamily: FONT, fontSize: 10, padding: MARGIN, lineHeight: 1.3 }}>
          {title && <Text style={{ fontSize: 15, marginBottom: 12 }}>{title}</Text>}
          {blocks.map((block, blockIndex) => "text" in block ? (
            <Text key={blockIndex} style={{ marginBottom: 5 }}>{block.text || " "}</Text>
          ) : (
            <View key={blockIndex} style={{ marginBottom: 8, borderBottom: 0.5, borderColor: "#cbd5e1" }}>
              {block.rows.map((row, rowIndex) => (
                <View style={ROW_STYLE} key={rowIndex}>
                  {row.map((value, column) => (
                    <Text key={column} style={{
                      width: `${100 / row.length}%`, padding: 4, fontSize: 8.5,
                      borderLeft: 0.5, borderColor: "#cbd5e1",
                    }}>{value || " "}</Text>
                  ))}
                </View>
              ))}
            </View>
          ))}
        </Page>
      ))}
    </PdfDocument>,
  );
}

async function pdfWord(pages: string[][][]) {
  const document = new WordDocument({
    sections: pages.map((rows) => ({
      children: rows.flatMap((row): (Paragraph | Table)[] => row.length === 1
        ? [new Paragraph(row[0])]
        : [new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [new TableRow({ children: row.map((text) => new TableCell({ children: [new Paragraph(text)] })) })],
          })]),
    })),
  });
  return Packer.toBuffer(document);
}

function pdfExcel(pages: string[][][]) {
  const workbook = utils.book_new();
  pages.forEach((rows, index) => {
    const worksheet = utils.aoa_to_sheet(rows);
    const widths: number[] = [];
    for (const row of rows) {
      row.forEach((cell, column) => {
        widths[column] = Math.min(55, Math.max(widths[column] ?? 14, cell.length));
      });
    }
    worksheet["!cols"] = widths.map((wch) => ({ wch }));
    utils.book_append_sheet(workbook, worksheet, `Page ${index + 1}`);
  });
  return write(workbook, { type: "buffer", bookType: "xlsx", compression: true }) as Buffer;
}

export async function convertDocument(data: Uint8Array, source: ConversionSource, target: ConversionTarget) {
  try {
    if (source === "pdf") {
      const pages = await readPdfTextRows(data, { ocr: recognizePdfPages });
      return target === "docx" ? pdfWord(pages) : pdfExcel(pages);
    }
    const sections = source === "docx" ? await readWordDocument(data) : await readExcelDocument(data, source === "xls");
    return await officePdf(sections, source !== "docx");
  } catch (error) {
    if (error instanceof DocumentConversionError) throw error;
    throw new DocumentConversionError("The selected file could not be converted. Check that it opens in its original application.");
  }
}
