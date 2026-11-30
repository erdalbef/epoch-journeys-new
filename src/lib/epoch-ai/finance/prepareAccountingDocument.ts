import "server-only";

import type { AccountingCategory, FinanceDocumentType, Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { loadAccountingUploadOptions } from "@/lib/accounting/accountingUploadOptions";
import {
  findRecordedAccountingUpload, invoiceReference, referenceKey, referenceQuery, type ExistingAccountingUpload,
} from "@/lib/accounting/accountingUploadDuplicate";
import { normalizeEvidence } from "@/lib/accounting/savedDocumentMatching";
import type { FinanceDocumentAssessment } from "./assessFinanceDocument";

const ledgerSelect = {
  status: true, type: true, amount: true, direction: true, currency: true, bankAccountId: true,
  statementLine: { select: {
    transactionDate: true, matchStatus: true, amount: true, direction: true, currency: true,
    bankStatement: { select: { bankAccountId: true, status: true } },
  } },
} satisfies Prisma.BankTransactionSelect;

type Ledger = Prisma.BankTransactionGetPayload<{ select: typeof ledgerSelect }>;

export type AccountingDocumentDraft = {
  year: number | null;
  month: number | null;
  periodNote: string;
  category: AccountingCategory | null;
  subcategory: string | null;
  title: string;
  type: FinanceDocumentType | null;
  documentDate: string | null;
  referenceNumber: string | null;
  description: string;
  supplierId: string | null;
  tourId: string | null;
  bookingId: string | null;
  departureDateId: string | null;
  bankAccountId: string | null;
};

export async function findRelatedAccountingSource(
  { supplierId, referenceNumber, type, documentDate, fileName }: {
    supplierId: string | null; referenceNumber: string | null;
    type: FinanceDocumentType | null; documentDate: Date | null; fileName?: string;
  },
  repository: Pick<Prisma.TransactionClient, "supplierPayable" | "expense"> = db,
) {
  const key = referenceKey(referenceNumber);
  if (!supplierId || !referenceNumber || !key || !type) return null;
  const supplierInvoiceNumber = referenceQuery(referenceNumber);
  const related = { id: true, title: true, supplierInvoiceNumber: true, invoiceDate: true,
    tourId: true, bookingId: true, departureDateId: true, documentUrl: true } as const;
  const isPayable = type === "SUPPLIER_INVOICE" || type === "SUPPLIER_CREDIT_NOTE";
  const isExpense = type === "EXPENSE_INVOICE" || type === "EXPENSE_RECEIPT";
  if (!isPayable && !isExpense) return null;
  const kind = normalizeEvidence(fileName);
  const payableType = type === "SUPPLIER_CREDIT_NOTE" ? "CREDIT_NOTE"
    : /\bpro\s?forma\b/.test(kind) ? "PROFORMA"
    : /\bdeposit invoice\b/.test(kind) ? "DEPOSIT_INVOICE"
    : /\bfinal invoice\b/.test(kind) ? "FINAL_INVOICE"
    : { not: "CREDIT_NOTE" as const };
  const rows = isPayable ? await repository.supplierPayable.findMany({
    where: { supplierId, supplierInvoiceNumber, approvalStatus: { notIn: ["CANCELLED", "REJECTED"] },
      documentType: payableType,
    },
    take: 30,
    select: { ...related, payments: { select: { bankTransactions: { select: ledgerSelect } } } },
  }) : await repository.expense.findMany({
    where: { supplierId, supplierInvoiceNumber, approvalStatus: { notIn: ["CANCELLED", "REJECTED"] } },
    take: 30, select: { ...related, receiptUrl: true, bankTransactions: { select: ledgerSelect } },
  });
  const exact = rows.filter((row) => referenceKey(row.supplierInvoiceNumber) === key &&
    (!documentDate || !row.invoiceDate || row.invoiceDate.toISOString().slice(0, 10) === documentDate.toISOString().slice(0, 10)));
  if (exact.length !== 1) return null;
  const row = exact[0];
  const attachment = row.documentUrl || ("receiptUrl" in row && type === "EXPENSE_RECEIPT" && row.receiptUrl)
    ? { label: row.title, href: isPayable ? `/admin/supplier-payables/${row.id}` : `/admin/finance/expenses/${row.id}` }
    : null;
  return { ...row, isPayable, attachment, movements: "payments" in row
    ? row.payments.flatMap(({ bankTransactions }) => bankTransactions)
    : row.bankTransactions };
}

function verifiedPaymentPeriods(ledger: Ledger[]) {
  const matches = ledger.flatMap((entry) => {
    const line = entry.statementLine;
    if (!line || line.matchStatus !== "MATCHED" || line.bankStatement.status === "ARCHIVED" ||
      line.bankStatement.bankAccountId !== entry.bankAccountId || entry.status !== "POSTED" ||
      entry.type === "OPENING_BALANCE" || line.currency !== entry.currency || line.direction !== entry.direction ||
      !line.amount.equals(entry.amount)) return [];
    return [{ month: line.transactionDate.toISOString().slice(0, 7), account: entry.bankAccountId }];
  });
  return { months: [...new Set(matches.map(({ month }) => month))], accounts: [...new Set(matches.map(({ account }) => account))] };
}

export function findAccountingSupplier(name: string | null, suppliers: { id: string; name: string }[]) {
  const normalized = normalizeEvidence(name);
  if (!normalized) return null;
  const exact = suppliers.filter((supplier) => normalizeEvidence(supplier.name) === normalized);
  if (exact.length === 1) return exact[0].id;
  if (exact.length > 1 || normalized.split(" ").length < 2) return null;
  const partial = suppliers.filter((supplier) => {
    const candidate = normalizeEvidence(supplier.name);
    return candidate.split(" ").length >= 2 &&
      (`${normalized} `.startsWith(`${candidate} `) || `${candidate} `.startsWith(`${normalized} `));
  });
  return partial.length === 1 ? partial[0].id : null;
}

export async function prepareAccountingDocument(
  assessment: FinanceDocumentAssessment,
  fileName: string,
  hash: string,
  legacyOriginal: ExistingAccountingUpload | null,
) {
  const options = await loadAccountingUploadOptions();
  const type = assessment.uploadType;
  const supplierId = ["payable", "expense", "supplier"].includes(assessment.module ?? "")
    ? findAccountingSupplier(assessment.counterparty, options.suppliers) : null;
  const referenceNumber = invoiceReference(assessment.reference) || null;
  const documentDate = assessment.documentDate ? new Date(`${assessment.documentDate}T12:00:00Z`) : null;
  const lookup = { hash, type, supplierId, referenceNumber, documentDate, fileName };
  const [recorded, source] = await Promise.all([
    findRecordedAccountingUpload(lookup),
    findRelatedAccountingSource(lookup),
  ]);
  const duplicate = recorded ?? source?.attachment ?? legacyOriginal;
  const { months, accounts } = verifiedPaymentPeriods(source?.movements ?? []);
  const period = months.length === 1 ? months[0] : assessment.documentDate?.slice(0, 7);
  const [year, month] = (period ?? "").split("-").map(Number);
  const tourReference = normalizeEvidence(assessment.tourReference);
  const tourMatches = tourReference ? options.tours.filter(({ title, tourCode }) =>
    normalizeEvidence(title) === tourReference || normalizeEvidence(tourCode) === tourReference,
  ) : [];
  const bookingReference = normalizeEvidence(assessment.bookingReference);
  const bookingMatches = bookingReference ? options.bookings.filter(({ bookingReference: id, bookingDisplayCode }) =>
    normalizeEvidence(id) === bookingReference || normalizeEvidence(bookingDisplayCode) === bookingReference,
  ) : [];
  const draft: AccountingDocumentDraft = {
    year: months.length > 1 || !year ? null : year,
    month: months.length > 1 || !month ? null : month,
    periodNote: months.length === 1 ? "Accounting month comes from the matched bank movement."
      : months.length > 1 ? "Matched payments span several months. Choose the month you are preparing."
      : assessment.documentDate ? "Accounting month is suggested from the document date. Verify it against the payment period before saving."
      : "Select the accounting period before saving.",
    category: assessment.category,
    subcategory: assessment.uploadSubcategory,
    title: [assessment.counterparty, [assessment.documentKind, referenceNumber].filter(Boolean).join(" ")].filter(Boolean).join(" – ").slice(0, 230) || assessment.fileName,
    type,
    documentDate: assessment.documentDate,
    referenceNumber,
    description: assessment.evidence,
    supplierId,
    tourId: options.tours.find(({ id }) => id === source?.tourId)?.id ??
      (tourMatches.length === 1 ? tourMatches[0].id : null),
    bookingId: options.bookings.find(({ id }) => id === source?.bookingId)?.id ??
      (bookingMatches.length === 1 ? bookingMatches[0].id : null),
    departureDateId: options.departures.find(({ id }) => id === source?.departureDateId)?.id ?? null,
    bankAccountId: accounts.length === 1 && options.bankAccounts.some(({ id }) => id === accounts[0]) ? accounts[0] : null,
  };
  return { draft, options, duplicate };
}
