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
