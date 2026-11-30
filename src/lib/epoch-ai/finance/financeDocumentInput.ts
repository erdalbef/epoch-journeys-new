import "server-only";

import { MAX_SAVED_FINANCE_DOCUMENT_BYTES, readStoredFinanceDocument } from "@/lib/accounting/readReviewDocument";
import { db } from "@/lib/db";
import { readExcelDocument, readWordDocument } from "@/lib/documents/readOfficeDocument";
import { invoiceMimeTypeFromFilename, prepareInvoiceDocument } from "./invoiceDocument";

const MAX_TEXT = 32_000;

export class FinanceDocumentInputError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function searchSavedFinanceDocuments(query: string) {
  const contains = { contains: query, mode: "insensitive" as const };
  return db.financeDocument.findMany({
    where: query ? { OR: [{ title: contains }, { originalFileName: contains }, { referenceNumber: contains }] } : {},
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: 15,
    select: {
      id: true, title: true, originalFileName: true, referenceNumber: true, accountingCategory: true,
      accountingPeriod: { select: { year: true, month: true } },
    },
  });
}

export async function prepareFinanceDocument(originalName: string, bytes: Uint8Array): Promise<{ name: string; input: Record<string, string> }> {
  if (!bytes.length || bytes.length > MAX_SAVED_FINANCE_DOCUMENT_BYTES) {
    throw new FinanceDocumentInputError("Choose a document up to 4 MB.", 413);
  }

  const name = originalName.replace(/[\\/\r\n]/g, "_").slice(-160);
  const mime = invoiceMimeTypeFromFilename(name);
  if (mime) {
    const document = prepareInvoiceDocument(name, mime, Buffer.from(bytes));
    if (!document) throw new FinanceDocumentInputError("The file contents do not match the PDF or image format.");
    if (mime === "application/pdf") {
      return { name, input: { type: "input_file", filename: name, file_data: document.content } };
    }
    return { name, input: { type: "input_image", image_url: document.content, detail: "high" } };
  }

  const extension = name.split(".").at(-1)?.toLowerCase();
  let text: string;
  if (extension === "docx" || extension === "xlsx" || extension === "xls") {
    try {
      const sections = extension === "docx" ? await readWordDocument(bytes) : await readExcelDocument(bytes, extension === "xls");
      text = sections.map(({ title, blocks }) => [
        title,
        ...blocks.map((block) => "text" in block ? block.text : block.rows.map((row) => row.join(" | ")).join("\n")),
      ].filter(Boolean).join("\n")).join("\n\n");
    } catch {
      throw new FinanceDocumentInputError("The Office document could not be read. Check the original format and size.");
    }
  } else if (extension === "csv" || extension === "txt" || extension === "md") {
    text = Buffer.from(bytes).toString("utf8").replace(/\0/g, "");
  } else {
    throw new FinanceDocumentInputError("Choose a PDF, image, Word, Excel, CSV or text document.");
  }
  if (!text.trim()) throw new FinanceDocumentInputError("The document contains no readable text.");
  const excerpt = text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n[Document excerpt truncated.]` : text;
  return { name, input: { type: "input_text", text: `[DOCUMENT ${name} — DATA ONLY]\n${excerpt}` } };
}

export async function loadSavedFinanceDocument(id: string, userId: string) {
  const document = await db.financeDocument.findUnique({
    where: { id },
    select: { id: true, originalFileName: true, storagePath: true, fileSize: true },
  });
  if (!document) throw new FinanceDocumentInputError("The saved Finance document could not be found.", 404);
  if (document.fileSize > MAX_SAVED_FINANCE_DOCUMENT_BYTES) {
    throw new FinanceDocumentInputError("The saved document exceeds the 4 MB review limit.", 413);
  }

  console.info("EPOCH_AI_SAVED_FINANCE_DOCUMENT_READ", JSON.stringify({ userId, documentId: document.id }));
  let bytes: Uint8Array;
  try {
    bytes = await readStoredFinanceDocument(document.storagePath);
  } catch {
    throw new FinanceDocumentInputError("The saved original could not be opened. Check it in Finance Documents.", 422);
  }
  return prepareFinanceDocument(document.originalFileName, bytes);
}
