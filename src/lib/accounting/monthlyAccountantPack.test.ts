import { describe, it, expect, vi } from "vitest";
import JSZip from "jszip";
import ExcelJS from "exceljs";
import { buildMonthlyAccountantPack, safeArchiveName, type MonthlyPackData } from "./monthlyAccountantPack";

const pdf=Buffer.from("%PDF-1.4\nOriginal statement bytes");
const evidence=Buffer.from("%PDF-1.4\nOriginal invoice bytes");
const table=(name:string,headers:string[],rows:(string|number|null)[][])=>({name,headers,rows,note:"Review only"});
function data():MonthlyPackData {
  return {year:2026,month:9,periodStatus:"READY",statementRowCount:2,unmatchedStatementRows:2,duplicateReferenceRows:0,officialStatementCount:1,issuedSalesCount:1,expenseSourceCount:1,
    movements:[table("Bank movements",["Description","Debit","Credit"],[["=HYPERLINK(1)",null,500],["Deposit",300,null]])],
    expenses:[table("Supplier documents",["Type","Approved amount"],[["PROFORMA",300]]),table("Expense records",["Source","Amount"],[["PERSONAL_CARD",20]])],
    income:[table("Issued sales records",["Type","Total amount"],[["INVOICE",400]]),table("Customer payments",["Amount"],[[500]])],
    originals:[
      {kind:"statement",label:"Statement",filename:"statement.pdf",locator:"private-1",expectedPdf:true},
      {kind:"proof",label:"Invoice",filename:"invoice.pdf",locator:"private-2",size:evidence.length},
      {kind:"proof",label:"Alias",filename:"invoice-copy.pdf",locator:"private-3",size:evidence.length},
      {kind:"proof",label:"Unavailable",filename:"missing.pdf",locator:null},
    ]};
}
describe("monthly accountant review pack",()=>{
 it("creates the five requested sections; preserves exact bytes and deduplicates only exact originals",async()=>{
   const read=vi.fn(async(o)=>o.kind==="statement"?pdf:evidence);
   const result=await buildMonthlyAccountantPack(data(),read);
   expect(result.filename).toBe("Epoch-Accountant-2026-09-Review.zip");expect(result.missingCount).toBe(1);
   const z=await JSZip.loadAsync(result.buffer);
   for(const f of ["01 Bank Movements.xlsx","02 Bank Statements/B001 - statement.pdf","03 Expense Sheet.xlsx","04 Income Sheet.xlsx","05 Proof Documents/P001 - invoice.pdf","05 Proof Documents/Proof Index.xlsx","Read Me.txt"])expect(z.file(f)).not.toBeNull();
   expect(await z.file("02 Bank Statements/B001 - statement.pdf")!.async("nodebuffer")).toEqual(pdf);
   expect(await z.file("05 Proof Documents/P001 - invoice.pdf")!.async("nodebuffer")).toEqual(evidence);
   expect(z.file("05 Proof Documents/P002 - invoice-copy.pdf")).toBeNull();
   const index=new ExcelJS.Workbook();await index.xlsx.load(await z.file("05 Proof Documents/Proof Index.xlsx")!.async("nodebuffer") as any);
   expect(index.getWorksheet("Original files")!.getCell("H6").value).toBe("05 Proof Documents/P001 - invoice.pdf");
   expect(index.getWorksheet("Original files")!.getCell("I7").value).toBe("Original unavailable");
   expect(await z.file("Read Me.txt")!.async("string")).toContain("not final accounts");
   expect(await z.file("Read Me.txt")!.async("string")).not.toContain("private-");
 });
 it("keeps bank movements, invoices, customer payments, proformas and personal-card records distinct, with literal spreadsheet strings",async()=>{
   const z=await JSZip.loadAsync((await buildMonthlyAccountantPack(data(),async(o)=>o.kind==="statement"?pdf:evidence)).buffer);
   const book=new ExcelJS.Workbook();await book.xlsx.load(await z.file("01 Bank Movements.xlsx")!.async("nodebuffer") as any);
   expect(book.getWorksheet("Bank movements")!.getCell("A4").value).toBe("=HYPERLINK(1)");
   expect(book.getWorksheet("Bank movements")!.getCell("C4").value).toBe(500);
   const income=new ExcelJS.Workbook();await income.xlsx.load(await z.file("04 Income Sheet.xlsx")!.async("nodebuffer") as any);
   expect(income.getWorksheet("Issued sales records")!.getCell("B4").value).toBe(400);
   expect(income.getWorksheet("Customer payments")!.getCell("A4").value).toBe(500);
   const expense=new ExcelJS.Workbook();await expense.xlsx.load(await z.file("03 Expense Sheet.xlsx")!.async("nodebuffer") as any);
   expect(expense.getWorksheet("Supplier documents")!.getCell("A4").value).toBe("PROFORMA");
   expect(expense.getWorksheet("Expense records")!.getCell("A4").value).toBe("PERSONAL_CARD");
 });
 it("does not substitute an invalid bank PDF or file with incorrect size",async()=>{
   const r=await buildMonthlyAccountantPack(data(),async()=>Buffer.from("not a PDF"));
   expect(r.missingCount).toBe(4);const z=await JSZip.loadAsync(r.buffer);
   expect(z.file("02 Bank Statements/B001 - statement.pdf")).toBeNull();
   expect(z.file("05 Proof Documents/P001 - invoice.pdf")).toBeNull();
 });
 it("neutralizes archive paths and never treats empty tables as complete",async()=>{
   expect(safeArchiveName("../../..\\evil.pdf")).toBe("evil.pdf");
   const d=data();d.movements=[table("Bank movements",["Reference"],[])];d.originals=[];d.statementRowCount=0;
   const z=await JSZip.loadAsync((await buildMonthlyAccountantPack(d,async()=>pdf)).buffer);
   expect(await z.file("Read Me.txt")!.async("string")).toContain("not proof there was no activity");
 });
});
