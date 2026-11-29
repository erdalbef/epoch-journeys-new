import "server-only";

import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { auditBankStatement } from "@/lib/epoch-ai/finance/bankStatementAudit";
import { bankStatementFileName } from "./bankStatementFileName";
import {
  accountingMonthDocumentFilter,
  paidExpensesAwaitingStatement,
  purchaseDocumentsAwaitingStatement,
} from "./statementPaymentMonth";

export async function reviewAccountantStatements(year: number, month: number) {
  const monthDocuments = accountingMonthDocumentFilter(year, month);
  const supportingInvoice = {
    where: {
      AND: [monthDocuments, { type: { in: ["SUPPLIER_INVOICE", "EXPENSE_INVOICE", "EXPENSE_RECEIPT"] } }],
    },
    select: { id: true },
    take: 1,
  } satisfies Prisma.FinanceDocumentFindManyArgs;

  const [statements, unclassified, pendingDocuments, pendingExpenses] = await Promise.all([
    db.bankStatement.findMany({
      where: { accountingPeriod: { is: { year, month } }, currency: "EUR" },
      select: {
        bankAccountId: true,
        fileName: true,
        lines: {
          select: {
            id: true,
            amount: true,
            currency: true,
            direction: true,
            transactionDate: true,
            reference: true,
            matchStatus: true,
            matchedBankTransactionId: true,
            matchedBankTransaction: {
              select: {
                id: true,
                amount: true,
                currency: true,
                direction: true,
                transactionDate: true,
                reference: true,
                status: true,
                type: true,
                documents: supportingInvoice,
                expense: { select: { documents: supportingInvoice } },
                supplierPayablePayment: { select: { payable: { select: { documents: supportingInvoice } } } },
              },
            },
          },
        },
      },
    }),
    db.financeDocument.count({ where: { AND: [monthDocuments, { accountingCategory: null }] } }),
    db.financeDocument.count({ where: purchaseDocumentsAwaitingStatement(year, month) }),
    db.expense.count({ where: paidExpensesAwaitingStatement(year, month) }),
  ]);

  const lines = statements.flatMap((statement) => statement.lines);
  const auditLines = lines.map((line) => ({
    ...line,
    amount: Number(line.amount),
    matchedBankTransaction: line.matchedBankTransaction
      ? { ...line.matchedBankTransaction, amount: Number(line.matchedBankTransaction.amount) }
      : null,
  }));
  const { issues } = auditBankStatement(auditLines, [], null);
  const unmatched = issues.filter(({ line }) => line.matchStatus === "UNMATCHED").length;
  const mismatches = issues.filter(({ line }) => line.matchStatus === "MATCHED").length;
  const missingInvoices = lines.filter((line) => {
    const transaction = line.matchedBankTransaction;
    return line.matchStatus === "MATCHED" && line.direction === "OUT" &&
      transaction?.status === "POSTED" &&
      (transaction.type === "SUPPLIER_PAYMENT" || transaction.type === "EXPENSE_PAYMENT") &&
      !transaction.documents.length && !transaction.expense?.documents.length &&
      !transaction.supplierPayablePayment?.payable.documents.length;
  }).length;

  const warnings: string[] = [];
  if (!statements.length) warnings.push("This month has no imported EUR bank statement.");
  else if (!lines.length) warnings.push("The imported statements have no transaction lines to compare.");
  const pdfAccounts = new Set(statements.filter((record) =>
    /\.pdf$/i.test(bankStatementFileName(record.fileName)),
  ).map((record) => record.bankAccountId));
  const movementAccounts = new Set(statements.filter((record) => record.lines.length).map((record) => record.bankAccountId));
  const missingPdfCount = [...movementAccounts].filter((id) => !pdfAccounts.has(id)).length;
  const missingMovementCount = [...pdfAccounts].filter((id) => !movementAccounts.has(id)).length;
  if (missingPdfCount) warnings.push(`${missingPdfCount} account(s) with imported movements are missing a PDF in Bank Statements.`);
  if (missingMovementCount) warnings.push(`${missingMovementCount} account(s) with a PDF statement still need movements imported for reconciliation.`);
  if (unmatched) warnings.push(`${unmatched} statement movement(s) await a ledger match.`);
  if (mismatches) warnings.push(`${mismatches} recorded statement match(es) disagree with the ledger.`);
  if (missingInvoices) warnings.push(`${missingInvoices} matched purchase payment(s) have no linked invoice or receipt in this package.`);
  if (unclassified) warnings.push(`${unclassified} document(s) need an Accounting category.`);
  if (pendingDocuments) warnings.push(`${pendingDocuments} purchase document(s) filed to this month await a statement match.`);
  if (pendingExpenses) warnings.push(`${pendingExpenses} recorded bank expense(s) await a statement match.`);

  return { statementCount: statements.length, statementLineCount: lines.length, warnings };
}
