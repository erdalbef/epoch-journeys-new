import type { Prisma } from "@prisma/client";

export function accountingMonthDates(year: number, month: number) {
  return {
    gte: new Date(Date.UTC(year, month - 1, 1)),
    lt: new Date(Date.UTC(year, month, 1)),
  };
}

export function matchedOutgoingStatementPayment(
  dates?: ReturnType<typeof accountingMonthDates>,
): Prisma.BankTransactionWhereInput {
  return {
    status: "POSTED",
    direction: "OUT",
    statementLine: { is: { matchStatus: "MATCHED", direction: "OUT", transactionDate: dates } },
  };
}

const statementBasedPurchaseDocument: Prisma.FinanceDocumentWhereInput = {
  accountingCategory: "EXPENSES_PURCHASES",
  OR: [
    { type: "SUPPLIER_INVOICE", supplierPayableId: { not: null } },
    { type: "SUPPLIER_PAYMENT_PROOF", supplierPayablePaymentId: { not: null } },
    {
      type: { in: ["EXPENSE_INVOICE", "EXPENSE_RECEIPT"] },
      expense: { is: { paymentSource: "COMPANY_BANK" } },
    },
    {
      type: { in: ["SUPPLIER_INVOICE", "SUPPLIER_PAYMENT_PROOF", "EXPENSE_INVOICE", "EXPENSE_RECEIPT"] },
      bankTransactionId: { not: null },
    },
  ],
};

function purchaseDocumentPaymentEvidence(
  dates?: ReturnType<typeof accountingMonthDates>,
): Prisma.FinanceDocumentWhereInput {
  const payment = matchedOutgoingStatementPayment(dates);
  return {
    OR: [
      { bankTransaction: { is: payment } },
      { supplierPayablePayment: { is: { bankTransactions: { some: payment } } } },
      {
        supplierPayablePaymentId: null,
        supplierPayable: { is: { payments: { some: { bankTransactions: { some: payment } } } } },
      },
      { expense: { is: { bankTransactions: { some: payment } } } },
    ],
  };
}

export function accountingMonthDocumentFilter(year: number, month: number): Prisma.FinanceDocumentWhereInput {
  return {
    OR: [
      {
        accountingPeriod: { is: { year, month } },
        OR: [{ accountingCategory: null }, { NOT: statementBasedPurchaseDocument }],
      },
      { AND: [statementBasedPurchaseDocument, purchaseDocumentPaymentEvidence(accountingMonthDates(year, month))] },
    ],
  };
}

export function purchaseDocumentsAwaitingStatement(year: number, month: number): Prisma.FinanceDocumentWhereInput {
  return {
    AND: [
      { accountingPeriod: { is: { year, month } } },
      statementBasedPurchaseDocument,
      { NOT: purchaseDocumentPaymentEvidence() },
    ],
  };
}

export function monthlyAdditionalExpenseFilter(year: number, month: number): Prisma.ExpenseWhereInput {
  const dates = accountingMonthDates(year, month);
  return {
    currency: "EUR",
    paymentStatus: { not: "CANCELLED" },
    approvalStatus: { notIn: ["REJECTED", "CANCELLED"] },
    OR: [
      {
        paymentSource: "COMPANY_BANK",
        paymentStatus: "PAID",
        bankTransactions: { some: matchedOutgoingStatementPayment(dates) },
      },
      { paymentSource: { not: "COMPANY_BANK" }, expenseDate: dates },
    ],
  };
}

export function paidExpensesAwaitingStatement(year: number, month: number): Prisma.ExpenseWhereInput {
  const dates = accountingMonthDates(year, month);
  return {
    paymentSource: "COMPANY_BANK",
    paymentStatus: "PAID",
    approvalStatus: { notIn: ["REJECTED", "CANCELLED"] },
    OR: [{ paidAt: dates }, { paidAt: null, expenseDate: dates }],
    bankTransactions: { none: matchedOutgoingStatementPayment() },
  };
}
