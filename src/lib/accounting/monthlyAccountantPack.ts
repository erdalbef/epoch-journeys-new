import { adminViews, linkProofs, officeViews } from "./monthlyReportViews";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { createHash } from "node:crypto";

export type PackCell = string | number | null;
export type PackTable = { name: string; headers: string[]; rows: PackCell[][]; note: string; evidenceKeys?: string[]; crmKeys?: (string|null|undefined)[] };
export type PackOriginal = {
  kind: "statement" | "proof"; links?: string[];
  label: string; filename: string; locator: string | null; size?: number | null;
  reference?: string | null; documentDate?: string | null; category?: string | null; legacyLocators?: string[]; expectedPdf?: boolean;
};
export type MonthlyPackData = {
  year: number; month: number; periodStatus: string;
  movements: PackTable[]; expenses: PackTable[]; income: PackTable[];
  statementRowCount: number; unmatchedStatementRows: number; duplicateReferenceRows: number;
  officialStatementCount: number; issuedSalesCount: number; expenseSourceCount: number;
  originals: PackOriginal[];
};
export const MAX_MONTHLY_ORIGINAL_BYTES = 8 * 1024 * 1024;
export const MAX_MONTHLY_ORIGINAL_TOTAL = 128 * 1024 * 1024;
export const MAX_MONTHLY_ORIGINALS = 600;
const MAX_TEXT = 1000;
const currencyFormat = '#,##0.00;[Red](#,##0.00)';
function cleanCell(value: PackCell): PackCell {
  // ExcelJS writes strings as text, never as formulas. Strip forbidden XML controls.
  return typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, MAX_TEXT) : value;
}
export function safeArchiveName(value: string) {
  // No user-supplied paths, drive names, dot components or special device names.
  return (value.split(/[\\/]/).pop() || "original").normalize("NFC")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/^[. ]+|[. ]+$/g, "").slice(0, 170) || "original";
}
export function formatDate(value: Date | null | undefined): string {
  return value ? value.toISOString().slice(0, 10) : "";
}
export function numeric(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value); return Number.isFinite(n) ? n : null;
}
export async function tableWorkbook(title: string, period: string, tables: PackTable[], external = false) {
  const book = new ExcelJS.Workbook();
  book.creator = "Epoch Journeys OOD";
  book.subject = title + " — " + period + (external ? "" : " (internal review)");
  for (const table of tables) {
    const sheet = book.addWorksheet(table.name);
    const w = Math.max(2, table.headers.length);
    sheet.addRow([title + " — " + period]);
    sheet.mergeCells(1, 1, 1, w);
    sheet.getCell("A1").font = { bold: true, size: 15, color: { argb: "FFFFFFFF" } };
    sheet.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1F3A" } };
    sheet.getRow(1).height = 25;
    if (!external) {
      sheet.addRow([table.note]);
      sheet.mergeCells(2, 1, 2, w);
      sheet.getCell("A2").alignment = { wrapText: true, vertical: "middle" };
      sheet.getRow(2).height = 38;
    }
    const header=external?2:3;
    const row = sheet.addRow(table.headers);
    row.font = { bold: true, color: { argb: "FFFFFFFF" } };
    row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF244363" } };
    row.alignment = { wrapText: true, vertical: "middle" }; row.height = 29;
    for (const values of table.rows) {
      if (values.length !== table.headers.length) throw new Error("Accountant export table shape invalid.");
      sheet.addRow(values.map(cleanCell));
    }
    sheet.views = [{ state: "frozen", ySplit: header }];
    if (table.rows.length) sheet.autoFilter = { from: { row: header, column: 1 }, to: { row: header + table.rows.length, column: table.headers.length } };
    table.headers.forEach((name, i) => {
      const column = sheet.getColumn(i + 1);
      const currency = /amount|debit|credit|balance|total|tax|paid|cost|reimbursed|net movement/i.test(name) && !/currency|status|date|type|source|count/i.test(name);
      const max = table.rows.reduce((n, r) => Math.max(n, String(r[i] ?? "").length), name.length);
      column.width = Math.min(48, Math.max(12, max + 2));
      if (currency) column.numFmt = currencyFormat;
    });
    for (let i = header+1; i <= sheet.rowCount; i++) {
      const r=sheet.getRow(i);
      r.alignment={vertical:"middle",wrapText:true}; r.height=28;
      if (i % 2 === 0) r.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFF2F5F8"}};
    }
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
export async function buildMonthlyAccountantPack(
  data: MonthlyPackData,
  readOriginal: (original: PackOriginal) => Promise<Uint8Array>,
  copy: "review" | "admin" | "office" | "proofs" = "review",
) {
  if (data.originals.length > MAX_MONTHLY_ORIGINALS) throw new Error("Too many original files for one monthly package.");
  const period = `${data.year}-${String(data.month).padStart(2,"0")}`;
  const zip = new JSZip();
  const external=copy==="office"||copy==="proofs";
  const onlyProofs=copy==="proofs";
  const links=new Map<string,Set<string>>();
  const evidenceRows:PackCell[][]=[];
  const statementRows:PackCell[][]=[];
  const proofVersion=createHash("sha256").update(period);
  const one="01 Bank Movements/",two="02 Bank Statements/",three="03 Expense Sheet/",four="04 Income Sheet/",five="05 Proof Documents/";
  if(!onlyProofs)zip.folder(two);
  zip.folder(five);
  const fingerprints = new Map<string,string>();
  const originalRows: PackCell[][] = [];
  const missing: string[] = [];
  let storedBytes=0, statementSequence=0, proofSequence=0;
  for (const original of data.originals) {
    const code = original.kind === "statement" ? "B" + String(++statementSequence).padStart(3,"0") : "P" + String(++proofSequence).padStart(3,"0");
    if(onlyProofs&&original.kind==="statement")continue;
    const filename = safeArchiveName(original.filename);
    const extension=filename.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase()??"";
    const bank=original.kind==="statement";
    const directory=bank?(external&&!original.expectedPdf&&extension!=="pdf"?one:two):five;
    if(!bank)proofVersion.update(JSON.stringify([code,original.documentDate,original.reference]));
    let relative = "", status = "Original unavailable";
    try {
      if(external&&!/^(?:pdf|png|jpe?g|webp|gif|tiff?|heic|heif|xlsx?|docx?|csv|ods|odt)$/i.test(extension))throw Error("Review document format");
      if (!original.locator || (original.size != null && (original.size < 1 || original.size > MAX_MONTHLY_ORIGINAL_BYTES))) throw new Error("Original not available within limit");
      const bytes = Buffer.from(await readOriginal(original));
      if ((original.expectedPdf || (external&&extension==="pdf")) && bytes.subarray(0,5).toString() !== "%PDF-") throw new Error("Bank PDF signature missing");
      if (!bytes.length || bytes.length > MAX_MONTHLY_ORIGINAL_BYTES || (original.size != null && bytes.length !== original.size)) throw new Error("Original size mismatch");
      // Deduplicate only exact bytes, and only within the same evidence section.
      const hash = original.kind + ":" + createHash("sha256").update(bytes).digest("hex");
      if(!bank)proofVersion.update(hash+"."+extension);
      const prior = fingerprints.get(hash);
      if (prior) { relative = prior; status = "Exact original already included"; }
      else {
        if (storedBytes + bytes.length > MAX_MONTHLY_ORIGINAL_TOTAL) throw new Error("TOTAL_LIMIT");
        storedBytes += bytes.length;
        relative = directory + code + (external ? "."+extension : " - "+filename);
        zip.file(relative,bytes); fingerprints.set(hash,relative); status="Included";
      }
    } catch(error) {
      if(error instanceof Error && error.message==="TOTAL_LIMIT") throw new Error("Monthly original files exceed the package size limit.");
      missing.push(code+" - "+filename);
    }
    if(relative){
      // For duplicate bytes use the first physical file's code on every referring record.
      const actual=relative.slice(relative.lastIndexOf("/")+1).slice(0,4);
      for(const key of original.links??[]){
        if(!key)continue;
        const set=links.get(key)??new Set<string>();set.add(actual);links.set(key,set);
      }
      (bank?statementRows:evidenceRows).push([actual,original.documentDate??"",original.reference??"",relative]);
    }
    originalRows.push([code,original.kind==="statement"?"Bank evidence":"Proof",original.documentDate??"",original.category??"",original.label,original.reference??"",filename,relative,status]);
  }
  const linked={...data,movements:linkProofs(data.movements,links),income:linkProofs(data.income,links),expenses:linkProofs(data.expenses,links)};
  if(external){
    const index=(rows:PackCell[][]):PackTable=>({name:"Files",headers:["Proof code","Document date","Reference","File within ZIP"],rows,note:""});
    const version=proofVersion.digest("hex").slice(0,10);
    if(!onlyProofs){
      const views=officeViews(linked);
      zip.file(one+"Bank Movements.xlsx",await tableWorkbook("Bank movements",period,[...views.movements,index(statementRows)],true));
      zip.file(three+"Expenses.xlsx",await tableWorkbook("Expenses",period,views.expenses,true));
      zip.file(four+"Income.xlsx",await tableWorkbook("Income",period,views.income,true));
    }
    zip.file(five+"Proof Index.xlsx",await tableWorkbook("Proof documents",period,[index(evidenceRows)],true));
    const partial=missing.length>0||(!onlyProofs&&(!data.statementRowCount||!data.officialStatementCount||!evidenceRows.length));
    const filename="Epoch-"+(onlyProofs?"Proofs":"Accounting")+"-"+period+"-"+version+(partial?"-Partial":"")+".zip";
    return {buffer:await zip.generateAsync({type:"nodebuffer",compression:"DEFLATE",compressionOptions:{level:4}}),filename,missingCount:missing.length,proofCount:new Set(evidenceRows.map(r=>r[0])).size};
  }
  zip.file("01 Bank Movements.xlsx",await tableWorkbook("Bank movements",period,linked.movements));
  zip.file("03 Expense Sheet.xlsx",await tableWorkbook("Expense records",period,linked.expenses));
  zip.file("04 Income Sheet.xlsx",await tableWorkbook("Income records",period,linked.income));
  if(copy==="admin"){
    const control:PackTable={name:"Monthly checks",headers:["Control","Value"],note:"EUR bank imports only. Documents retain their own currencies. Check the original file index and unmatched records before releasing a copy.",
      rows:[["Period status",data.periodStatus],["Imported bank lines",data.statementRowCount],["Unmatched bank lines",data.unmatchedStatementRows],["Repeated reference rows",data.duplicateReferenceRows],["Statement PDF records",data.officialStatementCount],["Unavailable original records",missing.length],["Issued sales records",data.issuedSalesCount],["Supplier and expense records",data.expenseSourceCount]]};
    zip.file("00 Admin.xlsx",await tableWorkbook("Epoch Admin",period,[control,...adminViews(linked)]));
  }
  zip.file("05 Proof Documents/Proof Index.xlsx",await tableWorkbook("Original file index",period,[{
    name:"Original files",headers:["Proof code","Section","Document date","Category","Record","Reference","Original filename","File within ZIP","Availability"],
    rows:originalRows,note:"Files are actual original bytes, not online links. A record marked unavailable has not been substituted or reconstructed."
  }]));
  const warnings=[
    "REVIEW COPY — not final accounts, not a submission, and not a change to the accounting period.",
    "Bank movements are imported statement observations. Credits are not automatically income and debits are not automatically expenses.",
    "Income sheet separates issued invoices/credit notes from payments received. Expense sheet separates supplier documents, supplier payments, expense records and cash. Do not add those tables together; one event can appear in multiple tables.",
    "Original documents are exported as recorded for this accounting month. Their presence does not establish payment, tax eligibility, allocation or independent supplier verification.",
    "No missing original is silently replaced. The file index lists unavailable originals. File availability is not proof completeness: records without registered proof may not be included in the unavailable-file count.",
    "Other months or off-system records may contain further documents. No imported lines, invoice rows or expense rows is not proof there was no activity.",
  ];
  zip.file("Read Me.txt",[`Epoch Journeys OOD — ${period}`,`Period status: ${data.periodStatus}`,...warnings,"",
    `Imported bank lines: ${data.statementRowCount}`,`Unmatched / not matched: ${data.unmatchedStatementRows}`,
    `Rows sharing an account/reference: ${data.duplicateReferenceRows}`,
    `Official statement PDF records: ${data.officialStatementCount}`,`Issued invoice or credit note records: ${data.issuedSalesCount}`,
    `Expense and supplier document records: ${data.expenseSourceCount}`,`Original files unavailable: ${missing.length}`,
    ...(missing.length?["","Unavailable: ",...missing]:[]),
  ].join("\r\n")+"\r\n");
  return {buffer:await zip.generateAsync({type:"nodebuffer",compression:"DEFLATE",compressionOptions:{level:4}}),filename:copy==="admin"?`Epoch-Admin-${period}-Internal.zip`:`Epoch-Accountant-${period}-Review.zip`,missingCount:missing.length};
}
