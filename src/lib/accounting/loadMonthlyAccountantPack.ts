import { db } from "@/lib/db";
import { accountingMonthDates, accountingMonthDocumentFilter } from "./statementPaymentMonth";
import { bankStatementFileName } from "./bankStatementFileName";
import { formatDate, numeric, type MonthlyPackData, type PackOriginal, type PackTable } from "./monthlyAccountantPack";

const LIMIT=500, BANK_LIMIT=2000;
function limit<T>(rows:T[],max=LIMIT):T[]{if(rows.length>max)throw new Error("Monthly accounting report exceeds the review scope limit.");return rows;}
const date=formatDate, num=numeric;
const proofName=(locator:string|null,fallback:string)=>{
  if(!locator)return fallback;
  if(/^https?:/i.test(locator)){try{const u=new URL(locator);if(u.search||u.hash||u.username||u.password)return fallback;return u.pathname.split("/").pop()||fallback;}catch{return fallback;}}
  return locator.includes("?")||locator.includes("#")?fallback:locator.split(/[\\/]/).pop()||fallback;
};
const proof=(name:string,filename:string,locator:string|null,reference:string|null,docDate:Date|null,category:string):PackOriginal=>({kind:"proof",label:name,filename,locator,reference,documentDate:date(docDate),category});

export async function loadMonthlyAccountantPack(year:number,month:number):Promise<MonthlyPackData|null>{
  const dates=accountingMonthDates(year,month);
  return db.$transaction(async tx=>{
    // Consistent, read-only snapshot of accounting data. No changes to period or reconciliation.
    await tx.$executeRaw`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`;
    const guard=await tx.$queryRaw<{ro:string;iso:string}[]>`SELECT current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS iso`;
    if(guard.length!==1||guard[0].ro!=="on"||guard[0].iso!=="repeatable read")throw new Error("Read-only accounting snapshot unavailable.");
    await tx.$executeRaw`SET LOCAL statement_timeout = '15000ms'`;
    const period=await tx.accountingPeriod.findUnique({where:{year_month:{year,month}},select:{id:true,status:true}});
    if(!period)return null;
    const [statements,lines,documents,sales,payments,payables,payablePayments,expenses,cash]=await Promise.all([
      tx.bankStatement.findMany({where:{accountingPeriodId:period.id,currency:"EUR"},select:{id:true,fileName:true,fileType:true,statementDate:true,openingBalance:true,closingBalance:true,currency:true,status:true,bankAccount:{select:{id:true,name:true,currency:true}},_count:{select:{lines:true}}},orderBy:[{statementDate:"asc"},{id:"asc"}],take:LIMIT+1}),
      tx.bankStatementLine.findMany({where:{bankStatement:{accountingPeriodId:period.id,currency:"EUR"}},select:{id:true,transactionDate:true,valueDate:true,description:true,reference:true,amount:true,balance:true,currency:true,direction:true,matchStatus:true,matchedBankTransactionId:true,bankStatement:{select:{id:true,bankAccount:{select:{id:true,name:true}},statementDate:true}}},orderBy:[{transactionDate:"asc"},{id:"asc"}],take:BANK_LIMIT+1}),
      // Include all explicitly filed evidence as well as the established payment-month view.
      // A document is returned once by ID; source filing month remains in the proof index.
      tx.financeDocument.findMany({where:{OR:[{accountingPeriodId:period.id},accountingMonthDocumentFilter(year,month)]},select:{id:true,title:true,type:true,accountingCategory:true,accountingPeriod:{select:{year:true,month:true}},originalFileName:true,documentDate:true,referenceNumber:true,storagePath:true,fileSize:true,salesDocumentId:true,paymentId:true,supplierPayableId:true,supplierPayablePaymentId:true,expenseId:true,bankTransactionId:true},orderBy:[{documentDate:"asc"},{id:"asc"}],take:LIMIT+1}),
      tx.salesDocument.findMany({where:{issueDate:dates,status:{in:["ISSUED","SENT","PARTIALLY_PAID","PAID"]},type:{in:["INVOICE","CREDIT_NOTE"]}},select:{id:true,type:true,status:true,documentNumber:true,issueDate:true,dueDate:true,currency:true,subtotal:true,taxTotal:true,totalAmount:true,amountPaid:true,balance:true,recipientName:true,recipientCompany:true,booking:{select:{partnerCompany:{select:{id:true}}}},pdfUrl:true},orderBy:[{issueDate:"asc"},{id:"asc"}],take:LIMIT+1}),
      tx.payment.findMany({where:{paidAt:dates},select:{id:true,status:true,method:true,amount:true,currency:true,reference:true,paidAt:true,agencyGroupName:true,booking:{select:{partnerCompany:{select:{id:true}}}}},orderBy:[{paidAt:"asc"},{id:"asc"}],take:LIMIT+1}),
      tx.supplierPayable.findMany({where:{invoiceDate:dates},select:{id:true,supplierId:true,supplierNameSnapshot:true,title:true,supplierInvoiceNumber:true,invoiceDate:true,dueDate:true,currency:true,approvedAmount:true,creditAmount:true,amountPaid:true,balance:true,approvalStatus:true,paymentStatus:true,documentType:true,documentUrl:true},orderBy:[{invoiceDate:"asc"},{id:"asc"}],take:LIMIT+1}),
      tx.supplierPayablePayment.findMany({where:{paymentDate:dates},select:{id:true,amount:true,currency:true,paymentDate:true,method:true,reference:true,proofUrl:true,payable:{select:{supplierId:true,supplierNameSnapshot:true,supplierInvoiceNumber:true,documentType:true,approvalStatus:true}}},orderBy:[{paymentDate:"asc"},{id:"asc"}],take:LIMIT+1}),
      tx.expense.findMany({where:{expenseDate:dates},select:{id:true,title:true,vendorName:true,supplier:{select:{id:true,name:true}},supplierInvoiceNumber:true,invoiceDate:true,expenseDate:true,paidAt:true,amount:true,currency:true,grossAmount:true,netAmount:true,taxAmount:true,originalAmount:true,originalCurrency:true,baseAmount:true,baseCurrency:true,direction:true,category:true,approvalStatus:true,paymentStatus:true,paymentSource:true,paymentMethod:true,paymentReference:true,reimbursedAmount:true,reimbursementStatus:true,receiptUrl:true,documentUrl:true},orderBy:[{expenseDate:"asc"},{id:"asc"}],take:LIMIT+1}),
      tx.cashTransaction.findMany({where:{accountingPeriodId:period.id,status:"POSTED"},select:{transactionDate:true,direction:true,amount:true,currency:true,counterparty:true,description:true,reference:true},orderBy:[{transactionDate:"asc"},{id:"asc"}],take:LIMIT+1}),
    ]);
    for(const rows of [statements,documents,sales,payments,payables,payablePayments,expenses,cash] as unknown[][])limit(rows);
    limit(lines,BANK_LIMIT);
    if(statements.reduce((sum,s)=>sum+s._count.lines,0)!==lines.length)throw new Error("Incomplete bank movement selection.");
    const referenceCounts=new Map<string,number>();
    const refKey=(l:typeof lines[number])=>l.reference?.trim()?l.bankStatement.bankAccount.id+"|"+l.reference.trim():"";
    for(const l of lines){const k=refKey(l);if(k)referenceCounts.set(k,(referenceCounts.get(k)||0)+1);}
    const duplicate=(l:typeof lines[number])=>(referenceCounts.get(refKey(l))||0)>1;
    const totalsByAccount=new Map<string,{name:string;currency:string;count:number;debitCents:number;creditCents:number;duplicateCount:number}>();
    for(const l of lines){const key=l.bankStatement.bankAccount.id+"|"+l.currency;const a=totalsByAccount.get(key)||{name:l.bankStatement.bankAccount.name,currency:l.currency,count:0,debitCents:0,creditCents:0,duplicateCount:0};
      const cents=Math.round(Number(l.amount)*100);if(!Number.isSafeInteger(cents)||cents<0)throw new Error("Invalid bank movement amount.");
      a.count++;if(l.direction==="IN")a.creditCents+=cents;else a.debitCents+=cents;
      if(duplicate(l))a.duplicateCount++;totalsByAccount.set(key,a);}
    const bankKey=(line:typeof lines[number])=>line.matchStatus==="MATCHED"&&line.matchedBankTransactionId?"bank:"+line.matchedBankTransactionId:"";
    const movementTables:PackTable[]=[
      {name:"Bank totals",headers:["Account","Currency","Imported lines","Debit","Credit","Net movement","Repeated reference rows"],
        rows:[...totalsByAccount.values()].map(a=>[a.name,a.currency,a.count,a.debitCents/100,a.creditCents/100,(a.creditCents-a.debitCents)/100,a.duplicateCount]),
        note:"Totals of imported observations by account/currency. Repeated reference rows are flagged; review duplicates before relying on totals. Zero rows means coverage not established."},
      {name:"Bank movements",evidenceKeys:lines.map(bankKey),headers:["Account","Statement date","Transaction date","Value date","Description","Bank reference","Debit","Credit","Currency","Line balance","Match status","Review"],
       rows:lines.map(l=>[l.bankStatement.bankAccount.name,date(l.bankStatement.statementDate),date(l.transactionDate),date(l.valueDate),l.description,l.reference,l.direction==="OUT"?num(l.amount):null,l.direction==="IN"?num(l.amount):null,l.currency,num(l.balance),l.matchStatus,duplicate(l)?"Repeated account/reference — review":!l.reference?.trim()?"Reference unrecorded":""]),
       note:"Imported statement lines, not income or expense postings. Month follows the statement's assigned accounting period. Repeated references are retained and flagged, not silently counted or deleted."},
      {name:"Statement records",evidenceKeys:statements.map(s=>"statement:"+s.id),headers:["Account","Statement date","Original filename","File type","Currency","Opening balance","Closing balance","Movement count","Status"],
       rows:statements.map(s=>[s.bankAccount.name,date(s.statementDate),bankStatementFileName(proofName(s.fileName,"statement-original")),s.fileType,s.currency,num(s.openingBalance),num(s.closingBalance),s._count.lines,s.status]),
       note:"Official evidence and movement-file records are both listed. Blank balances are unknown, not zero. Do not sum statement opening or closing balances."}
    ];
    const incomeTables:PackTable[]=[
      {name:"Issued sales records",evidenceKeys:sales.map(s=>"sale:"+s.id),crmKeys:sales.map(s=>s.booking?.partnerCompany?.id),headers:["Document date","Document number","Customer","Type","Status","Currency","Subtotal","Tax","Total amount","Paid amount","Balance","Due date"],
       rows:sales.map(s=>[date(s.issueDate),s.documentNumber,s.recipientCompany||s.recipientName,s.type,s.status,s.currency,num(s.subtotal),num(s.taxTotal),num(s.totalAmount),num(s.amountPaid),num(s.balance),date(s.dueDate)]),
       note:"Recorded issued invoices and credit notes by invoice issue date. Amounts/signs are as saved; proformas, draft and cancelled invoices are excluded. An empty list is not proof of no revenue."},
      {name:"Customer payments",evidenceKeys:payments.map(s=>"receipt:"+s.id),crmKeys:payments.map(s=>s.booking?.partnerCompany?.id),headers:["Payment date","Reference","Group","Method","Status","Currency","Amount"],
       rows:payments.map(p=>[date(p.paidAt),p.reference,p.agencyGroupName,p.method,p.status,p.currency,num(p.amount)]),
       note:"Recorded customer payment rows by payment date, including status. Payments and sales invoices may represent the same event; do not add them together."}
    ];
    incomeTables.push({name:"Bank credits for review",evidenceKeys:lines.filter(l=>l.direction==="IN").map(bankKey),headers:["Transaction date","Account","Bank reference","Description","Currency","Credit","Match status"],
      rows:lines.filter(l=>l.direction==="IN").map(l=>[date(l.transactionDate),l.bankStatement.bankAccount.name,l.reference,l.description,l.currency,num(l.amount),l.matchStatus]),
      note:"Bank credit context only — advances, owner funds, refunds and other receipts may be present. Not an income posting or revenue total."});
    const expenseTables:PackTable[]=[
      {name:"Supplier documents",evidenceKeys:payables.map(s=>"payable:"+s.id),crmKeys:payables.map(p=>p.supplierId),headers:["Invoice date","Reference","Supplier","Description","Type","Approval status","Payment status","Currency","Approved amount","Credit amount","Paid amount","Balance","Due date"],
       rows:payables.map(p=>[date(p.invoiceDate),p.supplierInvoiceNumber,p.supplierNameSnapshot,p.title,p.documentType,p.approvalStatus,p.paymentStatus,p.currency,num(p.approvedAmount),num(p.creditAmount),num(p.amountPaid),num(p.balance),date(p.dueDate)]),
       note:"Recorded supplier payable documents by issue date. Proformas, deposits, credit notes, cancelled or unapproved records are clearly identified; not all rows are recognized expenses."},
      {name:"Supplier payments",evidenceKeys:payablePayments.map(s=>"paid:"+s.id),crmKeys:payablePayments.map(p=>p.payable.supplierId),headers:["Payment date","Reference","Supplier","Supplier invoice reference","Document type","Approval status","Method","Currency","Amount"],
       rows:payablePayments.map(p=>[date(p.paymentDate),p.reference,p.payable.supplierNameSnapshot,p.payable.supplierInvoiceNumber,p.payable.documentType,p.payable.approvalStatus,p.method,p.currency,num(p.amount)]),
       note:"Separate supplier payment records by payment date. Do not count them again as costs when a supplier invoice is present."},
      {name:"Expense records",evidenceKeys:expenses.map(s=>"expense:"+s.id),crmKeys:expenses.map(e=>e.supplier?.id),headers:["Expense date","Invoice date","Reference","Supplier or vendor","Description","Direction","Category","Approval status","Payment status","Payment source","Payment method","Paid date","Payment reference","Currency","Amount","Gross","Net","Tax","Original currency","Original amount","Base currency","Base amount","Reimbursement status","Reimbursed amount"],
       rows:expenses.map(e=>[date(e.expenseDate),date(e.invoiceDate),e.supplierInvoiceNumber,e.supplier?.name||e.vendorName,e.title,e.direction,e.category,e.approvalStatus,e.paymentStatus,e.paymentSource,e.paymentMethod,date(e.paidAt),e.paymentReference,e.currency,num(e.amount),num(e.grossAmount),num(e.netAmount),num(e.taxAmount),e.originalCurrency,num(e.originalAmount),e.baseCurrency,num(e.baseAmount),e.reimbursementStatus,num(e.reimbursedAmount)]),
       note:"Recorded expense entries, including personal card/cash and other sources when recorded. Statuses and currencies are as saved. No invented reimbursement, conversion or tax classification."},
      {name:"Cash records",headers:["Date","Direction","Counterparty","Description","Reference","Currency","Amount"],
       rows:cash.map(c=>[date(c.transactionDate),c.direction,c.counterparty,c.description,c.reference,c.currency,num(c.amount)]),
       note:"Posted cash records. Bank ATM withdrawals are not automatically expenses or cash disbursements; an empty list may indicate incomplete recording."}
    ];
    expenseTables.push({name:"Bank debits for review",evidenceKeys:lines.filter(l=>l.direction==="OUT").map(bankKey),headers:["Transaction date","Account","Bank reference","Description","Currency","Debit","Match status"],
      rows:lines.filter(l=>l.direction==="OUT").map(l=>[date(l.transactionDate),l.bankStatement.bankAccount.name,l.reference,l.description,l.currency,num(l.amount),l.matchStatus]),
      note:"Bank debit context only — advances, transfers, fees, withdrawals and other payments may be present. Not an expense posting or cost total."});
    const originals:PackOriginal[]=[
      ...statements.map(s=>({kind:"statement" as const,links:["statement:"+s.id],label:"Bank statement — "+s.bankAccount.name,filename:bankStatementFileName(proofName(s.fileName,"statement-original"))||"statement-original",locator:s.fileName,documentDate:date(s.statementDate),category:s.fileType||"Bank evidence",expectedPdf:s.fileType==="application/pdf"||s.fileType==="pdf"||/\.pdf$/i.test(s.fileName||""),
        legacyLocators:(()=>{const n=proofName(s.fileName,"");if(!n||n==="."||n===".."||/[:\\/]/.test(n))return [];const l=n.replace(/\s+/g,"-").replace(/[^a-zA-Z0-9._-]/g,"");const base="/uploads/accounting/"+year+"/"+String(month).padStart(2,"0")+"/";return ["/uploads/bank-statements/"+s.id+"/"+l,"/uploads/bank-statements/"+l,base+n,base+"bank-statements/"+n];})()})),
      ...documents.map(d=>({kind:"proof" as const,links:[
        d.salesDocumentId&&"sale:"+d.salesDocumentId,d.paymentId&&"receipt:"+d.paymentId,
        d.supplierPayablePaymentId?"paid:"+d.supplierPayablePaymentId:d.supplierPayableId&&"payable:"+d.supplierPayableId,
        d.expenseId&&"expense:"+d.expenseId,d.bankTransactionId&&"bank:"+d.bankTransactionId
      ].filter((key):key is string=>!!key),label:d.title,filename:d.originalFileName,locator:d.storagePath,size:d.fileSize,reference:d.referenceNumber,documentDate:date(d.documentDate),category:[d.accountingCategory||"Unclassified",d.type,d.accountingPeriod?`Filed ${d.accountingPeriod.year}-${String(d.accountingPeriod.month).padStart(2,"0")}`:"No filing period"].join(" / ")}))
    ];
    for(const s of sales){
      // Preserve issued invoice originals already in the saved proof index. Direct PDF fallback only if not recorded there.
      if(!documents.some(d=>d.salesDocumentId===s.id)) originals.push({...proof("Issued sales document",proofName(s.pdfUrl,(s.documentNumber||"sales-document")+".pdf"),s.pdfUrl,s.documentNumber,s.issueDate,"Sales / income"),links:["sale:"+s.id]});
    }
    for(const p of payables)if(p.documentUrl)originals.push({...proof("Supplier document",proofName(p.documentUrl,"supplier-document"),p.documentUrl,p.supplierInvoiceNumber,p.invoiceDate,"Supplier documents"),links:["payable:"+p.id]});
    for(const p of payablePayments)if(p.proofUrl)originals.push({...proof("Supplier payment proof",proofName(p.proofUrl,"payment-proof"),p.proofUrl,p.reference,p.paymentDate,"Supplier payments"),links:["paid:"+p.id]});
    for(const e of expenses)for(const locator of new Set([e.documentUrl,e.receiptUrl].filter((v):v is string=>Boolean(v))))originals.push({...proof("Expense proof",proofName(locator,"expense-proof"),locator,e.supplierInvoiceNumber,e.expenseDate,"Expenses"),links:["expense:"+e.id]});
    return {year,month,periodStatus:period.status,movements:movementTables,expenses:expenseTables,income:incomeTables,
      statementRowCount:lines.length,unmatchedStatementRows:lines.filter(l=>l.matchStatus!=="MATCHED"||!l.matchedBankTransactionId).length,duplicateReferenceRows:lines.filter(duplicate).length,
      officialStatementCount:statements.filter(s=>s.fileType==="application/pdf"||s.fileType==="pdf"||/\.pdf$/i.test(s.fileName||"")).length,
      issuedSalesCount:sales.length,expenseSourceCount:payables.length+expenses.length,originals};
  },{maxWait:10000,timeout:60000});
}
