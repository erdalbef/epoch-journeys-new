import { extractImportArchiveFile, type Preview, type PreviewRow } from "./importPreview";

const maxBytes = 4 * 1024 * 1024;
const invoice = /\.(?:pdf|jpg|jpeg|png|webp)$/i;

export function reviewKey(row: PreviewRow) {
  return JSON.stringify([row.source, row.path, row.sha256, row.proofCode]);
}

export function reviewRows(preview: Preview, files: readonly File[]) {
  const sources = new Map<string, File[]>();
  for (const file of files) {
    const siblings = sources.get(file.name) ?? [];
    siblings.push(file);
    sources.set(file.name, siblings);
  }
  return preview.rows.map(row => {
    const candidates = sources.get(row.source) ?? [];
    const archive = /\.zip$/i.test(row.source);
    let reason = "";
    if (row.status === "duplicate") reason = "Exact duplicate";
    else if (row.status === "empty") reason = "Empty file";
    else if (row.status !== "ready") reason = "Unsupported format";
    else if (!invoice.test(row.path)) reason = "Preview only";
    else if (row.bytes > maxBytes) reason = "Over 4 MiB";
    else if (preview.errors.length) reason = "Resolve inspection errors";
    else if (!candidates.length || !/^[a-f0-9]{64}$/.test(row.sha256)) reason = "Inspect again";
    else if (archive && candidates.length > 1) reason = "Review same-named ZIPs separately";
    return { row, key: reviewKey(row), candidates, archive, reason };
  });
}

export type ReviewItem = ReturnType<typeof reviewRows>[number];

// Open only the inspected original. Freeze a copy of standalone bytes before
// requesting consent so a later disk edit cannot replace the reviewed sample.
export async function openSample(item: ReviewItem): Promise<File> {
  const {row, candidates, archive, reason} = item;
  if (reason || row.status !== "ready" || !invoice.test(row.path) ||
      row.bytes < 1 || row.bytes > maxBytes) throw Error("This file is for local preview only.");
  if (archive) {
    if (candidates.length !== 1) throw Error("Review same-named ZIPs separately.");
    return extractImportArchiveFile(candidates[0], row.path, row.sha256, maxBytes);
  }
  for (const file of candidates) {
    if (file.size !== row.bytes || file.name !== row.path) continue;
    const bytes = await file.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const actual = Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("");
    if (actual === row.sha256) {
      return new File([bytes], file.name, {type: file.type, lastModified: file.lastModified});
    }
  }
  throw Error("The original file changed or became unavailable. Select it again.");
}
