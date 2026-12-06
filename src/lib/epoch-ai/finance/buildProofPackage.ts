import { movementEvidence, repeatedMovementIds, type ReviewedMovement } from "./periodFinanceReview";

const PROOF_PART_BYTES = 18 * 1024 * 1024;

function safeFileName(name: string) {
  return (name.split(/[/\\]/).pop() ?? "").replace(/[\u0000-\u001F\u007F<>:"|?*]/g, "_")
    .replace(/^\.+|[. ]+$/g, "").slice(0, 140) || "document";
}

export async function buildProofPackage(
  input: { period: string; currency: string; accountName: string; rows: ReviewedMovement[] },
  readOriginal = async (id: string) => {
    const res = await fetch(`/api/admin/finance/documents/${encodeURIComponent(id)}/download`, { cache: "no-store" });
    if (!res.ok) throw new Error("Original file unavailable.");
    return res.arrayBuffer();
  },
) {
  const [{ Workbook }, { default: JSZip }] = await Promise.all([import("exceljs"), import("jszip")]);
  const source = new Map<string, ReviewedMovement["documents"][number]>();
  for (const row of input.rows) {
    if (row.status !== "linked" || row.recordedMatchMismatch) continue;
    for (const document of row.documents) {
      if (!source.has(document.id)) source.set(document.id, document);
    }
  }

  const indexed = new Map<string, { proof: string; name: string }>();
  const missing = new Set<string>();
  const parts: { zip: InstanceType<typeof JSZip>; bytes: number }[] = [];
  const items = [...source.values()];
  for (let start = 0; start < items.length; start += 4) {
    const nextFiles = await Promise.all(items.slice(start, start + 4).map(async (item) => {
      if (item.fileSize > PROOF_PART_BYTES) return null;
      try {
        const bytes = await readOriginal(item.id);
        return bytes.byteLength && bytes.byteLength <= PROOF_PART_BYTES ? bytes : null;
      } catch {
        return null;
      }
    }));
    nextFiles.forEach((bytes, offset) => {
      const item = items[start + offset];
      if (!bytes) {
        missing.add(item.id);
        return;
      }

      let part = parts.at(-1);
      if (!part || part.bytes + bytes.byteLength > PROOF_PART_BYTES) {
        part = { zip: new JSZip(), bytes: 0 };
        parts.push(part);
      }
      const proof = `P${indexed.size + 1}`;
      const name = `${proof} - ${safeFileName(item.originalFileName)}`;
      indexed.set(item.id, { proof, name });
      part.zip.file(`Proofs/${name}`, bytes);
      part.bytes += bytes.byteLength;
    });
  }

  const workbook = new Workbook();
  const repeated = repeatedMovementIds(input.rows);
  const movements = workbook.addWorksheet("Bank movements");
  movements.addRow([input.period, input.accountName, input.currency]);
  movements.addRow(["Date", "Value date", "Bank reference", "Description", "Direction", "Currency", "Amount", "Evidence", "Proof"]);
  for (const row of input.rows) {
    const documents = row.status === "linked" && !row.recordedMatchMismatch ? row.documents : [];
    const proof = documents.flatMap(({ id }) => {
      const record = indexed.get(id);
      return record ? [record.proof] : [];
    });
    const status = repeated.has(row.id) ? "Repeated import; review before posting" : movementEvidence(row);
    const evidence = documents.some(({ id }) => missing.has(id)) ? `${status}; original unavailable` : status;
    movements.addRow([row.date, row.valueDate, row.reference, row.description, row.direction, row.currency,
      row.amount, evidence, proof.join(", ") || null]);
  }
  movements.columns = [13, 13, 22, 58, 13, 12, 16, 40, 22].map((width) => ({ width }));
  movements.getColumn(7).numFmt = "#,##0.00";
  movements.getRow(2).font = { bold: true };
  movements.views = [{ state: "frozen", ySplit: 2 }];
  movements.autoFilter = { from: { row: 2, column: 1 }, to: { row: movements.rowCount, column: 9 } };

  const index = workbook.addWorksheet("Proof index");
  index.addRow(["Proof", "File", "Document type", "Document date", "Filing month"]);
  for (const document of items) {
    const file = indexed.get(document.id);
    if (!file) continue;
    index.addRow([file.proof, file.name, document.provisional ? "PRO_FORMA_OR_DEPOSIT" : document.type, document.invoiceDate,
      document.filingPeriod ? `${document.filingPeriod.year}-${String(document.filingPeriod.month).padStart(2, "0")}` : null]);
  }
  index.columns = [12, 66, 30, 16, 16].map((width) => ({ width }));
  index.getRow(1).font = { bold: true };

  const baseName = `finance-${input.period}`;
  const report = await workbook.xlsx.writeBuffer();
  const files = [
    { name: `${baseName}-movements.xlsx`, blob: new Blob([new Uint8Array(report)], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }) },
    ...await Promise.all(parts.map(async ({ zip }, part) => ({
      name: `${baseName}-proofs-${part + 1}.zip`,
      blob: await zip.generateAsync({ type: "blob", compression: "DEFLATE", mimeType: "application/zip" }),
    }))),
  ];
  return { files, unavailableCount: missing.size };
}
