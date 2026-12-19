import {describe,it,expect,vi,beforeEach} from "vitest";
const mock=vi.hoisted(()=>({
  get:vi.fn(),execute:vi.fn(),guard:vi.fn(),period:vi.fn(),statements:vi.fn(),lines:vi.fn(),finance:vi.fn(),sales:vi.fn(),payments:vi.fn(),payables:vi.fn(),supplierPayments:vi.fn(),expenses:vi.fn(),cash:vi.fn()
}));
vi.mock("@/lib/db",()=>({db:{$transaction:mock.get}}));
import {loadMonthlyAccountantPack} from "./loadMonthlyAccountantPack";
const dt=new Date("2026-03-16T12:00:00Z");
const statement={id:"s",fileName:"https://mock.private.blob.vercel-storage.com/accounting/2026/03/statement.pdf",fileType:"application/pdf",statementDate:dt,openingBalance:"1000",closingBalance:"21951.04",currency:"EUR",status:"IMPORTED",bankAccount:{id:"acc",name:"EPOCH",currency:"EUR"},_count:{lines:2}};
const inLine={id:"l1",transactionDate:dt,valueDate:dt,description:"Owner funds",reference:"a",amount:"7000.00",balance:null,currency:"EUR",direction:"IN",matchStatus:"UNMATCHED",matchedBankTransactionId:null,bankStatement:{id:"s",statementDate:dt,bankAccount:{id:"acc",name:"EPOCH"}}};
const outLine={...inLine,id:"l2",reference:"b",description:"Supplier advance",amount:"111.11",direction:"OUT"};
beforeEach(()=>{
  vi.resetAllMocks();mock.execute.mockResolvedValue(0);mock.guard.mockResolvedValue([{ro:"on",iso:"repeatable read"}]);mock.period.mockResolvedValue({id:"p",status:"OPEN"});
  mock.statements.mockResolvedValue([statement]);mock.lines.mockResolvedValue([inLine,outLine]);
  for(const f of [mock.finance,mock.sales,mock.payments,mock.payables,mock.supplierPayments,mock.expenses,mock.cash])f.mockResolvedValue([]);
  mock.get.mockImplementation(fn=>fn({$executeRaw:mock.execute,$queryRaw:mock.guard,accountingPeriod:{findUnique:mock.period},bankStatement:{findMany:mock.statements},bankStatementLine:{findMany:mock.lines},financeDocument:{findMany:mock.finance},salesDocument:{findMany:mock.sales},payment:{findMany:mock.payments},supplierPayable:{findMany:mock.payables},supplierPayablePayment:{findMany:mock.supplierPayments},expense:{findMany:mock.expenses},cashTransaction:{findMany:mock.cash}}));
});
describe("monthly accountant data",()=>{
 it("uses a verified read-only snapshot and keeps bank receipt/debit observations out of sales and expense records",async()=>{
   const result=await loadMonthlyAccountantPack(2026,3);
   expect(mock.execute.mock.calls[0][0][0]).toContain("READ ONLY");
   expect(result!.movements[0].rows[0]).toEqual(["EPOCH","EUR",2,111.11,7000,6888.89,0]);
   expect(result!.income.find(t=>t.name==="Issued sales records")!.rows).toHaveLength(0);
   expect(result!.income.find(t=>t.name==="Bank credits for review")!.rows).toHaveLength(1);
   expect(result!.expenses.find(t=>t.name==="Expense records")!.rows).toHaveLength(0);
   expect(result!.expenses.find(t=>t.name==="Bank debits for review")!.rows).toHaveLength(1);
   expect(result!.statementRowCount).toBe(2);expect(result!.unmatchedStatementRows).toBe(2);
   expect(mock.finance.mock.calls[0][0].where.OR[0]).toEqual({accountingPeriodId:"p"});
   expect(mock.sales.mock.calls[0][0].where.type.in).toEqual(["INVOICE","CREDIT_NOTE"]);
   expect(result!.originals[0].expectedPdf).toBe(true);
 });
 it("fails closed if transaction is not read-only or a period is missing",async()=>{
   mock.guard.mockResolvedValueOnce([{ro:"off",iso:"repeatable read"}]);await expect(loadMonthlyAccountantPack(2026,3)).rejects.toThrow("Read-only");
   expect(mock.period).not.toHaveBeenCalled();
   mock.period.mockResolvedValueOnce(null);expect(await loadMonthlyAccountantPack(2026,3)).toBeNull();expect(mock.statements).not.toHaveBeenCalled();
 });
 it("retains duplicate reference observations and rejects missing movement rows",async()=>{
   mock.lines.mockResolvedValueOnce([inLine,{...outLine,reference:inLine.reference}]);
   const result=await loadMonthlyAccountantPack(2026,3);expect(result!.duplicateReferenceRows).toBe(2);expect(result!.movements[0].rows[0][6]).toBe(2);
   mock.lines.mockResolvedValueOnce([inLine]);await expect(loadMonthlyAccountantPack(2026,3)).rejects.toThrow("Incomplete bank");
 });
 it("keeps third-party personal expense source and amounts as recorded; preserves direct sales original",async()=>{
   mock.expenses.mockResolvedValueOnce([{id:"e",expenseDate:dt,invoiceDate:null,title:"Flight",vendorName:"Vendor",direction:"EXPENSE",category:"TRAVEL",approvalStatus:"DRAFT",paymentStatus:"PAID",paymentSource:"PERSONAL_CARD",paymentMethod:"CARD",currency:"EUR",amount:123.45,originalCurrency:"GBP",originalAmount:100,baseCurrency:"EUR",baseAmount:123.45,reimbursementStatus:"PENDING",reimbursedAmount:0,documentUrl:null,receiptUrl:null}]);
   mock.sales.mockResolvedValueOnce([{id:"sale",issueDate:dt,type:"INVOICE",documentNumber:"INV1",status:"ISSUED",recipientName:"Client",currency:"EUR",totalAmount:200,pdfUrl:"https://mock.private.blob.vercel-storage.com/accounting/2026/03/sales.pdf"}]);
   const result=await loadMonthlyAccountantPack(2026,3);
   const expense=result!.expenses.find(t=>t.name==="Expense records")!;expect(expense.rows[0][9]).toBe("PERSONAL_CARD");expect(expense.rows[0][19]).toBe(100);
   expect(result!.originals.some(o=>o.reference==="INV1"&&o.filename==="sales.pdf")).toBe(true);
 });
});

import JSZip from "jszip";
import ExcelJS from "exceljs";
import {buildMonthlyAccountantPack} from "./monthlyAccountantPack";
import {adminViews,officeViews} from "./monthlyReportViews";

const original=Buffer.from("%PDF-1.4\nSYNTHETIC");
const img=Buffer.from([137,80,78,71,13,10,26,10,1]);
const fileReader=async(o:{filename:string})=>o.filename.endsWith(".png")?img:original;
async function sheet(z:JSZip,n:string){
  const w=new ExcelJS.Workbook();
  const bytes=await z.file(n)!.async("arraybuffer");
  await w.xlsx.load(bytes);
  return w;
}
async function samplePack(){
  const document={id:"d",fileSize:original.length,originalFileName:"PRIVATE-LABEL.pdf",title:"PRIVATE-TITLE",documentDate:dt,referenceNumber:"INV-1",storagePath:"PRIVATE-PATH",type:"SUPPLIER_INVOICE",supplierPayableId:"p1"};
  mock.finance.mockResolvedValue([document,{...document,id:"d2",supplierPayableId:"p2",originalFileName:"duplicate.pdf"},{...document,id:"image",supplierPayableId:null,originalFileName:"photo.png",fileSize:img.length}]);
  const payable={supplierNameSnapshot:"Sample",title:"PRIVATE-MEMO",invoiceDate:dt,supplierInvoiceNumber:"INV-1",documentType:"INVOICE",approvalStatus:"APPROVED",paymentStatus:"UNPAID",currency:"USD",approvedAmount:80.13};
  mock.payables.mockResolvedValue([{...payable,id:"p1",supplierId:"PRIVATE-CRM-A"},{...payable,id:"p2",supplierId:"PRIVATE-CRM-B",supplierInvoiceNumber:"INV-2"},{...payable,id:"p3",supplierId:"PRIVATE-CRM-A",currency:"EUR"}]);
  const d=await loadMonthlyAccountantPack(2026,3);
  if(!d)throw Error("Fixture missing");
  return d;
}
describe("Monthly report audiences",()=>{
  it("keeps internal details and separate CRM and currency groups in Admin",async()=>{
    const d=await samplePack();
    const result=await buildMonthlyAccountantPack(d,fileReader,"admin");
    const z=await JSZip.loadAsync(result.buffer);
    expect(result.filename).toContain("Admin-2026-03-Internal");
    expect(z.file("Read Me.txt")).toBeTruthy();
    const w=await sheet(z,"00 Admin.xlsx");
    expect(w.getWorksheet("By counterparty")!.rowCount).toBe(6);
    expect(w.getWorksheet("Item detail")!.getCell("J5").value).toBe("P001");
    expect(w.getWorksheet("Item detail")!.getCell("J6").value).toBe("");
  });
  it("builds exactly five sections and no internal workbooks, labels, filenames, notes or CRM keys",async()=>{
    const d=await samplePack();
    const z=await JSZip.loadAsync((await buildMonthlyAccountantPack(d,fileReader,"office")).buffer);
    expect([...new Set(Object.keys(z.files).map(n=>n.split("/")[0]))].sort()).toEqual(["01 Bank Movements","02 Bank Statements","03 Expense Sheet","04 Income Sheet","05 Proof Documents"]);
    for(const n of Object.keys(z.files)){
      expect(n).not.toContain("PRIVATE");
      if(n.endsWith(".xlsx")){
        const book=await JSZip.loadAsync(await z.file(n)!.async("uint8array"));
        for(const f of Object.keys(book.files).filter(f=>f.endsWith(".xml"))){
          expect(await book.file(f)!.async("text")).not.toMatch(/PRIVATE|for review|unmatched|match status|review required|accountant note|repeated account|private\.blob|<f>/i);
        }
      }
    }
    const w=await sheet(z,"03 Expense Sheet/Expenses.xlsx");
    const rows=w.getWorksheet("Supplier documents")!;
    expect(rows.getRow(3).getCell(rows.columnCount).value).toBe("P001");
    expect(rows.getRow(4).getCell(rows.columnCount).value).toBe("P001");
  });
  it("ships original photos, deduplicates only identical evidence and uses the same proof codes in both ZIPs",async()=>{
    const d=await samplePack();
    const full=await buildMonthlyAccountantPack(d,fileReader,"office");
    const proof=await buildMonthlyAccountantPack(d,fileReader,"proofs");
    expect(proof.filename.replace("Proofs","Accounting")).toBe(full.filename);
    const z=await JSZip.loadAsync(proof.buffer);
    expect(Object.keys(z.files).every(n=>n.startsWith("05 Proof Documents/"))).toBe(true);
    expect(await z.file("05 Proof Documents/P001.pdf")!.async("nodebuffer")).toEqual(original);
    expect(z.file("05 Proof Documents/P002.pdf")).toBeNull();
    expect(await z.file("05 Proof Documents/P003.png")!.async("nodebuffer")).toEqual(img);
    expect(z.file("05 Proof Documents/Proof Index.xlsx")).toBeTruthy();
    const changed=await buildMonthlyAccountantPack(d,async o=>o.filename.endsWith(".png")?Buffer.alloc(img.length,8):original,"proofs");
    expect(changed.filename).not.toBe(proof.filename);
  });
  it("keeps unavailable documents out of the office index and alerts Admin",async()=>{
    const d=await samplePack();d.originals[1].locator=null;
    const pack=await buildMonthlyAccountantPack(d,fileReader,"office");
    expect(pack.missingCount).toBe(1);expect(pack.filename).toContain("Partial");
    const z=await JSZip.loadAsync(pack.buffer);
    const index=await sheet(z,"05 Proof Documents/Proof Index.xlsx");
    expect(index.worksheets[0].rowCount).toBe(4);
    expect(z.file("05 Proof Documents/P001.pdf")).toBeNull();
  });
  it("preserves repeated credits and withdrawals without creating revenue or expense",async()=>{
    mock.lines.mockResolvedValue([inLine,inLine,outLine]);mock.statements.mockResolvedValue([{...statement,_count:{lines:3}}]);
    const d=(await loadMonthlyAccountantPack(2026,3))!;
    const v=officeViews(d);expect(v.income[0].rows).toHaveLength(2);
    expect(v.expenses[0].rows).toHaveLength(1);expect(adminViews(d)[1].rows).toHaveLength(0);
    d.income[2].rows.pop();expect(()=>officeViews(d)).toThrow("coverage");
  });
  it("rejects missing fields, bad direction and inconsistent proof mappings",async()=>{
    const d=await samplePack();
    d.movements[1].rows[0][6]=1;expect(()=>officeViews(d)).toThrow("direction");
    d.movements[1].rows[0][6]=null;
    d.movements[1].headers[0]="Internal column";expect(()=>officeViews(d)).toThrow("column");
    d.movements[1].evidenceKeys=[];
    await expect(buildMonthlyAccountantPack(d,fileReader,"office")).rejects.toThrow("Proof references");
  });
});

it("groups by booking partner when linked, keeps names and signed credit notes distinct in detail",async()=>{
  const sale={issueDate:dt,status:"ISSUED",type:"INVOICE",currency:"EUR",totalAmount:10,booking:{partnerCompany:{id:"partner-1"}}};
  mock.sales.mockResolvedValue([{...sale,id:"a",recipientName:"Agency A"},{...sale,id:"b",recipientName:"Agency B"},
    {...sale,id:"c",type:"CREDIT_NOTE",totalAmount:-10,recipientName:"Agency B"}]);
  const d=(await loadMonthlyAccountantPack(2026,3))!;
  const [summary,items]=adminViews(d);
  expect(summary.rows.map(r=>r[7])).toEqual([20,-10]);
  expect(items.rows.map(r=>r[2])).toEqual(["Agency A","Agency B","Agency B"]);
  expect(JSON.stringify(officeViews(d))).not.toContain("partner-1");
});
