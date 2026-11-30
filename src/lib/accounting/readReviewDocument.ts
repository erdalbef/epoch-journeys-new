import "server-only";

import { readFile, realpath, stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { get } from "@vercel/blob";

import { readBoundedStream } from "@/lib/documents/readBoundedStream";
import { readPdfTextRows } from "@/lib/documents/pdfTextRows";
import { readWordDocument, readExcelDocument } from "@/lib/documents/readOfficeDocument";
import { normalizeEvidence } from "./savedDocumentMatching";

export const MAX_SAVED_FINANCE_DOCUMENT_BYTES = 4 * 1024 * 1024;

export async function readStoredFinanceDocument(locator: string): Promise<Uint8Array> {
  if (locator.startsWith("/uploads/")) {
    const root = await realpath(resolve("public", "uploads"));
    const file = await realpath(resolve("public", locator.slice(1)));
    if (!file.startsWith(root + sep)) throw new Error("Invalid file");
    const info = await stat(file);
    if (!info.isFile() || info.size > MAX_SAVED_FINANCE_DOCUMENT_BYTES) throw new Error("Invalid file");
    return readFile(file);
  }

  const url = new URL(locator);
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash) {
    throw new Error("Invalid storage location");
  }

  const abortSignal = AbortSignal.timeout(5_000);
  if (url.hostname.endsWith(".private.blob.vercel-storage.com")) {
    const file = await get(url.href, { access: "private", abortSignal });
    if (!file?.stream) throw new Error("Original file unavailable");
    return readBoundedStream(file.stream, MAX_SAVED_FINANCE_DOCUMENT_BYTES);
  }
  if (url.hostname.endsWith(".public.blob.vercel-storage.com")) {
    const file = await fetch(url, { cache: "no-store", redirect: "error", signal: abortSignal });
    if (!file.ok || !file.body) throw new Error("Original file unavailable");
    return readBoundedStream(file.body, MAX_SAVED_FINANCE_DOCUMENT_BYTES);
  }
  throw new Error("Invalid storage location");
}

export type OriginalReviewStatus =
  "reference-found" | "text-read" | "available" | "unreadable" | "unavailable" | "not-checked";

export async function readReviewDocument(
  document: { storagePath: string; fileSize: number; originalFileName: string },
  references: (string | null)[],
  onTextRead?: (text: string) => void,
): Promise<OriginalReviewStatus> {
  if (document.fileSize > MAX_SAVED_FINANCE_DOCUMENT_BYTES) return "not-checked";
  let bytes: Uint8Array;
  try {
    bytes = await readStoredFinanceDocument(document.storagePath);
    if (!bytes.length) return "unavailable";
  } catch {
    return "unavailable";
  }

  const extension = document.originalFileName.split(".").pop()?.toLowerCase();
  let text: string;
  try {
    if (extension === "pdf") {
      text = (await readPdfTextRows(bytes, { maxPages: 15 })).flat(2).join(" ");
    } else if (extension === "docx" || extension === "xlsx" || extension === "xls") {
      const sections = extension === "docx" ? await readWordDocument(bytes) : await readExcelDocument(bytes, extension === "xls");
      text = sections.flatMap(({ blocks }) =>
        blocks.flatMap((block) => "text" in block ? [block.text] : block.rows.flat()),
      ).join(" ");
    } else if (extension === "txt" || extension === "csv" || extension === "md") {
      text = Buffer.from(bytes).toString("utf8");
    } else {
      return "available";
    }
  } catch {
    return "unreadable";
  }

  const contents = ` ${normalizeEvidence(text)} `;
  if (!contents.trim()) return "unreadable";
  onTextRead?.(contents);
  return references.some((reference) => {
    const normalized = normalizeEvidence(reference);
    return normalized.length >= 5 && contents.includes(` ${normalized} `);
  }) ? "reference-found" : "text-read";
}
