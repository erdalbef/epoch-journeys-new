import type { AccountingCategory } from "@prisma/client";

export const accountingCategoryLabels = {
  BANK_STATEMENTS: "Bank Statements",
  SALES_INCOME: "Sales / Income",
  EXPENSES_PURCHASES: "Expenses / Purchases",
  CASH: "Cash",
  EMPLOYEES_ACCOUNTABLE_PERSONS: "Employees / Accountable Persons",
  OWNER_PERSONAL_PAYMENTS: "Owner / Personal Payments",
  OTHER_DOCUMENTS: "Other Documents",
  TRIP_GROUP_DOCUMENTATION: "Trip / Group Documentation",
} satisfies Record<AccountingCategory, string>;

export const financeDocumentRoutes = {
  statement: {
    label: "Bank Statement Import",
    href: "/admin/finance/bank-statements",
    categories: ["BANK_STATEMENTS"],
    use: "A bank or card statement covering a period with account movements. Import the transactions for reconciliation.",
  },
  payable: {
    label: "Supplier Payables",
    href: "/admin/supplier-payables",
    categories: ["EXPENSES_PURCHASES"],
    use: "A contractually tracked supplier charge for booked tour services including proformas, deposits, final invoices, supplier credits or proof of an associated payment. Supplier CRM membership alone does not make a charge a supplier payable.",
  },
  expense: {
    label: "Additional Expenses",
    href: "/admin/finance/expenses",
    categories: ["EXPENSES_PURCHASES", "EMPLOYEES_ACCOUNTABLE_PERSONS", "OWNER_PERSONAL_PAYMENTS"],
    use: "Office overhead, software, bank fees, incidental costs and employee or owner expenses/reimbursements. Preserve who actually paid and distinguish a reimbursement from owner funding.",
  },
  sales: {
    label: "Sales Documents",
    href: "/admin/finance/sales-documents",
    categories: ["SALES_INCOME"],
    use: "An invoice or credit note issued by Epoch Journeys to a customer or agency.",
  },
  payment: {
    label: "Payments",
    href: "/admin/payments",
    categories: ["SALES_INCOME"],
    use: "Evidence of a customer payment or advance received. Do not infer payment solely from an invoice.",
  },
  refund: {
    label: "Refunds",
    href: "/admin/finance/reports/refunds",
    categories: ["SALES_INCOME"],
    use: "Supporting evidence for a customer refund. Use the associated booking and existing refund when known.",
  },
  transfer: {
    label: "Bank Transfers",
    href: "/admin/finance/bank-transfers",
    categories: ["BANK_STATEMENTS"],
    use: "Evidence of a transfer between Epoch Journeys bank accounts. Verify that both accounts belong to the company.",
  },
  cash: {
    label: "Cash",
    href: "/admin/accounting/cash",
    categories: ["CASH"],
    use: "Receipt or voucher explicitly showing physical cash in or out. A card transaction is a bank movement.",
  },
  accounting: {
    label: "Monthly Accounting",
    href: "/admin/accounting",
    categories: ["EMPLOYEES_ACCOUNTABLE_PERSONS", "OWNER_PERSONAL_PAYMENTS", "OTHER_DOCUMENTS", "TRIP_GROUP_DOCUMENTATION"],
    use: "File employee settlements, owner funding or personal-payment evidence, tax, legal, insurance and other accounting documents, or group confirmations, itineraries, vouchers, rooming lists and other trip documents as applicable.",
  },
  supplier: {
    label: "Supplier CRM",
    href: "/admin/suppliers",
    categories: ["OTHER_DOCUMENTS", "TRIP_GROUP_DOCUMENTATION"],
    use: "Supplier quotes, agreed rate sheets, supplier contracts or amendments used as commercial evidence. These do not by themselves establish an invoice or payment.",
  },
} satisfies Record<string, { label: string; href: string; categories: AccountingCategory[]; use: string }>;

export type FinanceDocumentRoute = keyof typeof financeDocumentRoutes;

export const FINANCE_DOCUMENT_ROUTING_GUIDE = Object.entries(financeDocumentRoutes).map(([key, route]) =>
  `- ${key} (${route.label}): ${route.use} Accounting categories: ${route.categories.map((category) =>
    `${category} (${accountingCategoryLabels[category]})`,
  ).join(", ")}.`,
).join("\n");

export const FINANCE_DOCUMENT_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.xls,.csv,.txt,.md";
