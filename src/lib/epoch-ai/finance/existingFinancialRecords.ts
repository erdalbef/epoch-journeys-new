import "server-only";

import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

export type FinancialRecordSearch = {
  invoiceNumber: string;
  supplierName?: string;
  sha256?: string;
};

type Repository = Pick<
  Prisma.TransactionClient,
  "supplierPayable" | "expense" | "financeDocument" | "salesDocument"
>;

const LIMIT = 10;

function nameKey(value?: string | null) {
  return (value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

function supplierMatches(
  incoming: string,
  names: (string | null | undefined)[]
): boolean | null {
  const key = nameKey(incoming);
  const candidates = names.map(nameKey).filter(Boolean);

  if (!key || !candidates.length) return null;

  return candidates.includes(key);
}

function dateText(value: Date | null) {
  return value?.toISOString().slice(0, 10) ?? null;
}

export async function findExistingFinancialRecords(
  input: FinancialRecordSearch,
  repository: Repository = db
) {
  const invoiceNumber = input.invoiceNumber.trim();
  const supplierName = (input.supplierName ?? "").trim();
  const hash = (input.sha256 ?? "").trim().toLowerCase();

  if (
    !invoiceNumber ||
    invoiceNumber.length > 150 ||
    !/[\p{L}\p{N}]/u.test(invoiceNumber)
  ) {
    throw new Error("A valid invoice reference is required.");
  }

  if (supplierName.length > 250) {
    throw new Error("Supplier name is too long.");
  }

  if (hash && !/^[a-f0-9]{64}$/.test(hash)) {
    throw new Error("Invalid document fingerprint.");
  }

  const reference = {
    equals: invoiceNumber,
    mode: "insensitive" as const
  };

  const tag = hash ? "sha256-" + hash : "";

  const documentConditions: Prisma.FinanceDocumentWhereInput[] = [
    { referenceNumber: reference },
    { supplierPayable: { supplierInvoiceNumber: reference } },
    { expense: {
      direction: "EXPENSE",
      supplierInvoiceNumber: reference
    } },
    { salesDocument: { documentNumber: reference } }
  ];

  if (tag) {
    documentConditions.push({
      storedFileName: { contains: tag }
    });
  }

  const supplierSelect = {
    select: { name: true, legalName: true }
  } as const;

  const [payables, expenses, documents, sales] = await Promise.all([
    repository.supplierPayable.findMany({
      where: { supplierInvoiceNumber: reference },
      orderBy: { id: "asc" },
      take: LIMIT + 1,
      select: {
        id: true,
        title: true,
        supplierInvoiceNumber: true,
        supplierNameSnapshot: true,
        supplier: supplierSelect,
        invoiceDate: true,
        documentType: true,
        approvedAmount: true,
        currency: true,
        approvalStatus: true,
        paymentStatus: true,
        cancelledAt: true
      }
    }),

    repository.expense.findMany({
      where: {
        direction: "EXPENSE",
        supplierInvoiceNumber: reference
      },
      orderBy: { id: "asc" },
      take: LIMIT + 1,
      select: {
        id: true,
        title: true,
        vendorName: true,
        supplier: supplierSelect,
        supplierInvoiceNumber: true,
        invoiceDate: true,
        amount: true,
        currency: true,
        approvalStatus: true,
        paymentStatus: true
      }
    }),

    repository.financeDocument.findMany({
      where: { OR: documentConditions },
      orderBy: { id: "asc" },
      take: LIMIT + 1,
      select: {
        id: true,
        title: true,
        type: true,
        originalFileName: true,
        storedFileName: true,
        referenceNumber: true,
        documentDate: true,
        supplier: supplierSelect,
        expenseId: true,
        supplierPayableId: true,
        supplierPayablePaymentId: true,
        salesDocumentId: true,
        accountingCategory: true
      }
    }),

    repository.salesDocument.findMany({
      where: { documentNumber: reference },
      orderBy: { id: "asc" },
      take: LIMIT + 1,
      select: {
        id: true,
        documentNumber: true,
        issueDate: true,
        type: true,
        status: true,
        totalAmount: true,
        currency: true
      }
    })
  ]);

  return {
    searchedReference: invoiceNumber,

    entityScopeVerified: false as const,
    automaticAction: false as const,

    searchMethod: "Exact reference and optional stored fingerprint tag",

    truncated: {
      payables: payables.length > LIMIT,
      expenses: expenses.length > LIMIT,
      documents: documents.length > LIMIT,
      sales: sales.length > LIMIT
    },

    payables: payables.slice(0, LIMIT).map(row => ({
      id: row.id,
      title: row.title,
      supplierName: row.supplierNameSnapshot ||
        row.supplier?.legalName || row.supplier?.name || null,
      supplierNameMatches: supplierMatches(supplierName, [
        row.supplierNameSnapshot,
        row.supplier?.name,
        row.supplier?.legalName
      ]),
      invoiceNumber: row.supplierInvoiceNumber,
      invoiceDate: dateText(row.invoiceDate),
      documentType: row.documentType,
      approvedAmount: row.approvedAmount.toString(),
      currency: row.currency,
      approvalStatus: row.approvalStatus,
      recordedPaymentStatus: row.paymentStatus,
      cancelled: Boolean(row.cancelledAt)
    })),

    expenses: expenses.slice(0, LIMIT).map(row => ({
      id: row.id,
      title: row.title,
      supplierName: row.vendorName ||
        row.supplier?.legalName || row.supplier?.name || null,
      supplierNameMatches: supplierMatches(supplierName, [
        row.vendorName,
        row.supplier?.name,
        row.supplier?.legalName
      ]),
      invoiceNumber: row.supplierInvoiceNumber,
      invoiceDate: dateText(row.invoiceDate),
      recordedAmount: String(row.amount),
      currency: row.currency,
      approvalStatus: row.approvalStatus,
      recordedPaymentStatus: row.paymentStatus
    })),

    documents: documents.slice(0, LIMIT).map(row => ({
      id: row.id,
      title: row.title,
      type: row.type,
      originalFileName: row.originalFileName,
      referenceNumber: row.referenceNumber,
      documentDate: dateText(row.documentDate),
      supplierName: row.supplier?.legalName ||
        row.supplier?.name || null,
      supplierNameMatches: supplierMatches(supplierName, [
        row.supplier?.name,
        row.supplier?.legalName
      ]),
      storedFingerprintTagMatches: Boolean(
        tag && row.storedFileName.includes(tag)
      ),
      expenseId: row.expenseId,
      supplierPayableId: row.supplierPayableId,
      supplierPayablePaymentId: row.supplierPayablePaymentId,
      salesDocumentId: row.salesDocumentId,
      accountingCategory: row.accountingCategory
    })),

    sales: sales.slice(0, LIMIT).map(row => ({
      id: row.id,
      documentNumber: row.documentNumber,
      issueDate: dateText(row.issueDate),
      type: row.type,
      status: row.status,
      totalAmount: row.totalAmount.toString(),
      currency: row.currency,
      direction: "INCOME" as const
    })),

    limitations: [
      "Candidate records only; no automatic duplicate decision.",
      "Legal entity ownership is not verified.",
      "Recorded payment status is not independent payment evidence.",
      "Approved payable amounts and recorded expense amounts may differ from original invoice totals.",
      "Stored fingerprint tags are not independently verified file contents.",
      "Linked records must not be counted as separate obligations.",
      "No match does not prove that an invoice is new."
    ]
  };
}

export type ExistingFinancialRecordReview =
  Awaited<ReturnType<typeof findExistingFinancialRecords>>;