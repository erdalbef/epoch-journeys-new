import "server-only";

import { accountingPeriodReadiness } from "@/lib/accounting/periodReadiness";
import {
  accountingMonthDocumentFilter,
  monthlyAdditionalExpenseFilter,
  paidExpensesAwaitingStatement,
  purchaseDocumentsAwaitingStatement,
} from "@/lib/accounting/statementPaymentMonth";
import { db } from "@/lib/db";

export async function findAccountingMonths(query: string) {
  const match = /^(\d{4})(?:-(0?[1-9]|1[0-2]))?$/.exec(query);
  if (query && !match) return [];

  const periods = await db.accountingPeriod.findMany({
    where: match ? { year: Number(match[1]), month: match[2] ? Number(match[2]) : undefined } : undefined,
    select: { id: true, year: true, month: true, status: true },
    orderBy: [{ year: "desc" }, { month: "desc" }],
    take: 10,
  });
  return periods.map(({ id, year, month, status }) => ({
    id,
    label: `${year}-${String(month).padStart(2, "0")}`,
    detail: status,
  }));
}

export async function loadAccountingMonthContext(id: string) {
  const period = await db.accountingPeriod.findUnique({
    where: { id },
    select: {
      id: true,
      year: true,
      month: true,
      status: true,
      dueDate: true,
      submittedAt: true,
      closedAt: true,
      _count: {
        select: {
          bankStatements: { where: { currency: "EUR" } },
          cashTransactions: { where: { status: "POSTED" } },
        },
      },
    },
  });
  if (!period) throw new Error("Accounting month was not found.");

  const { year, month, status, dueDate, submittedAt, closedAt, _count } = period;
  const expenseFilter = monthlyAdditionalExpenseFilter(year, month);
  const reportDocuments = accountingMonthDocumentFilter(year, month);
  const monthStatementLines = { bankStatement: { accountingPeriodId: id, currency: "EUR" } };
  const [documents, expenseSummaryRows, expensesWithoutLinkedDocument, unmatchedStatementLines, matchedLinesWithoutLinkedDocuments,
    pendingPurchaseDocuments, pendingBankExpenses] =
    await Promise.all([
      db.financeDocument.findMany({
        where: reportDocuments,
        select: {
          accountingCategory: true,
          bankTransaction: { select: { statementLine: { select: { id: true } } } },
        },
      }),
      db.expense.count({ where: expenseFilter }),
      db.expense.count({
        where: {
          ...expenseFilter,
          documents: { none: { AND: [reportDocuments, { accountingCategory: { not: null } }] } },
        },
      }),
      db.bankStatementLine.count({ where: { ...monthStatementLines, matchStatus: "UNMATCHED" } }),
      db.bankStatementLine.count({
        where: { ...monthStatementLines, matchedBankTransaction: { is: { documents: { none: {} } } } },
      }),
      db.financeDocument.count({ where: purchaseDocumentsAwaitingStatement(year, month) }),
      db.expense.count({ where: paidExpensesAwaitingStatement(year, month) }),
    ]);

  return `ACCOUNTING MONTH SNAPSHOT (read-only; stored file availability and delivery have not been verified):\n${JSON.stringify({
    year, month, status, dueDate, submittedAt, closedAt,
    accountingPage: `/admin/accounting/${year}/${month}`,
    eurBankStatements: _count.bankStatements,
    postedCashTransactions: _count.cashTransactions,
    financeDocumentCount: documents.length,
    monthlyReadiness: accountingPeriodReadiness(documents, _count.bankStatements, _count.cashTransactions),
    additionalExpenseSummaryRows: expenseSummaryRows,
    additionalExpensesWithoutLinkedClassifiedFinanceDocument: expensesWithoutLinkedDocument,
    purchaseDocumentsAwaitingMatchInStoredFilingMonth: pendingPurchaseDocuments,
    recordedBankExpensesAwaitingStatementMatch: pendingBankExpenses,
    unmatchedEurStatementLines: unmatchedStatementLines,
    matchedEurStatementLinesWithoutLinkedFinanceDocuments: matchedLinesWithoutLinkedDocuments,
    financeDocumentsAwaitingStatementMatch: documents.filter((doc) =>
      doc.bankTransaction && !doc.bankTransaction.statementLine,
    ).length,
  })}`;
}
