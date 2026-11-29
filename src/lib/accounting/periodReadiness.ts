import { AccountingCategory, ExpenseApprovalStatus, ExpensePaymentStatus } from "@prisma/client";

export const PART_1_CATEGORIES: AccountingCategory[] = [
  AccountingCategory.BANK_STATEMENTS,
  AccountingCategory.SALES_INCOME,
  AccountingCategory.EXPENSES_PURCHASES,
  AccountingCategory.CASH,
];

export const PART_2_CATEGORIES: AccountingCategory[] = [
  AccountingCategory.EMPLOYEES_ACCOUNTABLE_PERSONS,
  AccountingCategory.OWNER_PERSONAL_PAYMENTS,
  AccountingCategory.OTHER_DOCUMENTS,
  AccountingCategory.TRIP_GROUP_DOCUMENTATION,
];

export function accountingPeriodReadiness(
  documents: { accountingCategory: AccountingCategory | null }[],
  eurBankStatements: number,
  postedCashTransactions: number,
) {
  let uncategorizedCount = 0;
  let part1FinanceDocumentCount = 0;
  let part2DocumentCount = 0;
  for (const { accountingCategory } of documents) {
    if (!accountingCategory) uncategorizedCount++;
    else if (PART_1_CATEGORIES.includes(accountingCategory)) part1FinanceDocumentCount++;
    else if (PART_2_CATEGORIES.includes(accountingCategory)) part2DocumentCount++;
  }

  const part1ItemCount = part1FinanceDocumentCount + eurBankStatements + postedCashTransactions;
  const issueCount = [eurBankStatements === 0, uncategorizedCount > 0, part1ItemCount === 0].filter(Boolean).length;
  return { uncategorizedCount, part1ItemCount, part2DocumentCount, issueCount, ready: issueCount === 0 };
}

export function monthlyAdditionalExpenseFilter(periodStart: Date, periodEnd: Date) {
  return {
    currency: "EUR",
    expenseDate: { gte: periodStart, lt: periodEnd },
    paymentStatus: { not: ExpensePaymentStatus.CANCELLED },
    approvalStatus: { notIn: [ExpenseApprovalStatus.REJECTED, ExpenseApprovalStatus.CANCELLED] },
  };
}
