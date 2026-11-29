import "server-only";

import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { comparePaymentEvidence, normalizeEvidence, type DocumentEvidence } from "./savedDocumentMatching";
import { readReviewDocument, type OriginalReviewStatus } from "./readReviewDocument";
import { accountingMonthDates, accountingMonthDocumentFilter } from "./statementPaymentMonth";

const MAX_MOVEMENTS = 500;
const MAX_DOCUMENTS = 500;
const MAX_ORIGINAL_READS = 30;
const REVIEWABLE_TYPES = ["SUPPLIER_INVOICE", "EXPENSE_INVOICE", "EXPENSE_RECEIPT", "INVOICE"] as const;

const documentSelect = {
  id: true, title: true, originalFileName: true, storagePath: true, fileSize: true, type: true,
  documentDate: true, referenceNumber: true,
  accountingPeriod: { select: { year: true, month: true } },
  supplier: { select: { name: true } },
  expenseId: true, supplierPayableId: true, bankTransactionId: true, salesDocumentId: true,
  expense: { select: {
    amount: true, grossAmount: true, currency: true, vendorName: true, invoiceDate: true, supplierInvoiceNumber: true,
    paymentReference: true, approvalStatus: true, paymentStatus: true,
  } },
  supplierPayable: { select: {
    currency: true, approvedAmount: true, invoiceDate: true, supplierNameSnapshot: true,
    supplierInvoiceNumber: true, supplierReference: true, approvalStatus: true,
    payments: { select: { amount: true, currency: true, reference: true } },
  } },
  salesDocument: { select: {
    totalAmount: true, currency: true, recipientCompany: true, recipientName: true, issueDate: true, documentNumber: true, status: true,
  } },
  bankTransaction: { select: { currency: true, direction: true, amount: true, reference: true } },
} satisfies Prisma.FinanceDocumentSelect;
type StoredDocument = Prisma.FinanceDocumentGetPayload<{ select: typeof documentSelect }>;

function evidenceFor(document: StoredDocument): DocumentEvidence {
  const { supplierPayable, expense, salesDocument, bankTransaction } = document;
  const currency = supplierPayable?.currency ?? expense?.currency ?? salesDocument?.currency ?? bankTransaction?.currency;
  return {
    currency,
    direction: bankTransaction?.direction ?? (salesDocument || document.type === "INVOICE" && !expense && !supplierPayable ? "IN" : "OUT"),
    amounts: [
      supplierPayable?.approvedAmount, expense?.grossAmount ?? expense?.amount, salesDocument?.totalAmount, bankTransaction?.amount,
      ...supplierPayable?.payments.filter((payment) => payment.currency === currency).map((payment) => payment.amount) ?? [],
    ].filter((amount) => amount != null).map(Number),
    names: [supplierPayable?.supplierNameSnapshot ?? null, expense?.vendorName ?? null,
      salesDocument?.recipientCompany ?? null, salesDocument?.recipientName ?? null, document.supplier?.name ?? null],
    references: [document.referenceNumber, supplierPayable?.supplierInvoiceNumber ?? null,
      supplierPayable?.supplierReference ?? null, expense?.supplierInvoiceNumber ?? null,
      expense?.paymentReference ?? null, salesDocument?.documentNumber ?? null, bankTransaction?.reference ?? null,
      ...supplierPayable?.payments.map((payment) => payment.reference) ?? []],
  };
}

function reviewable(document: StoredDocument) {
  return (REVIEWABLE_TYPES as readonly string[]).includes(document.type) &&
    !["CANCELLED", "REJECTED"].includes(document.supplierPayable?.approvalStatus ?? "") &&
    !["CANCELLED", "REJECTED"].includes(document.expense?.approvalStatus ?? "") &&
    document.expense?.paymentStatus !== "CANCELLED" &&
    !["CANCELLED", "DRAFT"].includes(document.salesDocument?.status ?? "");
}

function documentDate(document: StoredDocument) {
  return document.supplierPayable?.invoiceDate ?? document.expense?.invoiceDate ??
    document.salesDocument?.issueDate ?? document.documentDate;
}

function summarizeDocument(document: StoredDocument, status: OriginalReviewStatus, reasons: string[] = []) {
  const invoiceDate = documentDate(document);
  return {
    id: document.id,
    title: document.title,
    invoiceDate: invoiceDate?.toISOString().slice(0, 10) ?? null,
    filingPeriod: document.accountingPeriod,
    original: status,
    reasons,
  };
}

export async function reviewSavedDocuments(year: number, month: number, userId: string) {
  const filedInPeriod = { accountingPeriod: { is: { year, month } } };
  const dates = accountingMonthDates(year, month);
  const [monthDocuments, periodStatements, movements] = await Promise.all([
    db.financeDocument.findMany({
      where: { OR: [filedInPeriod, accountingMonthDocumentFilter(year, month)] },
      select: documentSelect,
      orderBy: { id: "asc" },
      take: MAX_DOCUMENTS + 1,
    }),
    db.bankStatement.findMany({
      where: { currency: "EUR", accountingPeriod: { is: { year, month } } },
      select: { id: true },
    }),
    db.bankStatementLine.findMany({
      where: {
        currency: "EUR",
        transactionDate: dates,
        matchStatus: { not: "IGNORED" },
        bankStatement: { currency: "EUR", accountingPeriod: { is: { year, month } } },
      },
      select: {
        id: true, bankStatementId: true, amount: true, currency: true, direction: true,
        transactionDate: true, matchStatus: true, description: true, reference: true,
        matchedBankTransaction: {
          select: {
            id: true, expenseId: true, amount: true, currency: true, direction: true, status: true, type: true,
            supplierPayablePayment: { select: { payableId: true } },
            payment: { select: { salesDocuments: { select: { id: true } } } },
          },
        },
      },
      orderBy: [{ transactionDate: "asc" }, { id: "asc" }],
      take: MAX_MOVEMENTS + 1,
    }),
  ]);

  const limitedMovements = movements.slice(0, MAX_MOVEMENTS);
  const outgoing = [...new Set(limitedMovements.filter((line) => line.direction === "OUT").map((line) => Number(line.amount)))];
  const incoming = [...new Set(limitedMovements.filter((line) => line.direction === "IN").map((line) => Number(line.amount)))];
  const ledger = limitedMovements.flatMap((line) =>
    line.matchedBankTransaction ? [line.matchedBankTransaction] : [],
  );
  const references = limitedMovements.flatMap(({ reference, description }) => [
    reference?.trim() ?? "",
    ...normalizeEvidence(description).split(" ").filter((token) => /\d/.test(token)),
  ].filter((value) => value.length >= 5 && value.length <= 80));
  const crossMonthDocuments = limitedMovements.length ? await db.financeDocument.findMany({
    where: {
      NOT: filedInPeriod,
      type: { in: [...REVIEWABLE_TYPES] },
      OR: [
        { referenceNumber: { in: [...new Set(references)], mode: "insensitive" } },
        { bankTransactionId: { in: ledger.map(({ id }) => id) } },
        { expenseId: { in: ledger.flatMap(({ expenseId }) => expenseId ? [expenseId] : []) } },
        { supplierPayableId: { in: ledger.flatMap((txn) => txn.supplierPayablePayment?.payableId ? [txn.supplierPayablePayment.payableId] : []) } },
        { salesDocumentId: { in: ledger.flatMap((txn) => txn.payment?.salesDocuments.map(({ id }) => id) ?? []) } },
        { bankTransaction: { is: { currency: "EUR", OR: [
          { direction: "IN", amount: { in: incoming } }, { direction: "OUT", amount: { in: outgoing } },
        ] } } },
        { expense: { is: { currency: "EUR", OR: [{ amount: { in: outgoing } }, { grossAmount: { in: outgoing } }] } } },
        { supplierPayable: { is: { currency: "EUR", OR: [
          { approvedAmount: { in: outgoing } },
          { payments: { some: { currency: "EUR", amount: { in: outgoing } } } },
        ] } } },
        { salesDocument: { is: { currency: "EUR", totalAmount: { in: incoming } } } },
      ],
    },
    select: documentSelect,
    orderBy: { id: "asc" },
    take: MAX_DOCUMENTS + 1,
  }) : [];

  const documents = new Map([
    ...monthDocuments.slice(0, MAX_DOCUMENTS), ...crossMonthDocuments.slice(0, MAX_DOCUMENTS),
  ].map((document) => [document.id, document]));
  const evidence = [...documents.values()].filter(reviewable).map((document) => ({
    document, evidence: evidenceFor(document),
  }));

  const suggestions = limitedMovements.map((line) => {
    const amount = Number(line.amount);
    const transaction = line.matchedBankTransaction;
    const validLedgerMatch = line.matchStatus === "MATCHED" && transaction?.status === "POSTED" &&
      transaction.type !== "OPENING_BALANCE" && transaction.direction === line.direction &&
      transaction.currency === line.currency && Number(transaction.amount) === amount;
    const linked = validLedgerMatch ? evidence.filter(({ document }) =>
      document.bankTransactionId === transaction.id ||
      (document.expenseId && document.expenseId === transaction.expenseId) ||
      (document.supplierPayableId && document.supplierPayableId === transaction.supplierPayablePayment?.payableId) ||
      (document.salesDocumentId && transaction.payment?.salesDocuments.some(({ id }) => id === document.salesDocumentId)),
    ) : [];
    const dateDistance = (document: StoredDocument) => {
      const date = documentDate(document);
      return date ? Math.abs(date.getTime() - line.transactionDate.getTime()) : Number.MAX_SAFE_INTEGER;
    };
    const matches = linked.length > 0 ? linked.map(({ document }) => ({
      document, reasons: ["Saved statement-to-ledger match with a linked document"],
    })) : evidence.flatMap(({ document, evidence: invoice }) => {
      const reasons = comparePaymentEvidence({ ...line, amount }, invoice);
      return reasons.length ? [{ document, reasons }] : [];
    }).sort((a, b) => b.reasons.length - a.reasons.length ||
      dateDistance(a.document) - dateDistance(b.document));
    return { line, amount, matches, confirmed: linked.length > 0, validLedgerMatch };
  });

  const linkedIds = new Set(suggestions.filter(({ confirmed }) => confirmed)
    .flatMap(({ matches }) => matches.map(({ document }) => document.id)));
  const possibleIds = new Set(suggestions.filter(({ confirmed }) => !confirmed)
    .flatMap(({ matches }) => matches.map(({ document }) => document.id)));
  const awaitingPayment = monthDocuments.slice(0, MAX_DOCUMENTS)
    .filter((document) => reviewable(document) && !linkedIds.has(document.id) && !possibleIds.has(document.id));
  const originalIds = new Set([
    ...linkedIds, ...possibleIds, ...monthDocuments.slice(0, MAX_DOCUMENTS).map(({ id }) => id),
  ]);
  const originals = [...originalIds].slice(0, MAX_ORIGINAL_READS);

  // Identifiers are sufficient to audit the access. File content and bank details stay out of logs.
  console.info("EPOCH_ACCOUNTING_DOCUMENT_REVIEW", JSON.stringify({
    userId, year, month, statementIds: periodStatements.map(({ id }) => id),
    documentIds: [...documents.keys()], originalReadIds: originals,
  }));

  const originalStatuses = new Map<string, OriginalReviewStatus>();
  const stopAt = Date.now() + 38_000;
  for (let offset = 0; offset < originals.length && Date.now() < stopAt; offset += 6) {
    await Promise.all(originals.slice(offset, offset + 6).map(async (id) => {
      const document = documents.get(id);
      if (!document) return;
      originalStatuses.set(id, await readReviewDocument(document, evidenceFor(document).references));
    }));
  }

  const rows = suggestions.map(({ line, amount, matches, confirmed, validLedgerMatch }) => ({
    id: line.id, statementId: line.bankStatementId, date: line.transactionDate.toISOString().slice(0, 10),
    description: line.description?.slice(0, 220) || line.reference?.slice(0, 120) || "Bank movement",
    amount, currency: line.currency, direction: line.direction,
    status: confirmed ? "linked" as const : matches.length ? "possible" as const : "no-document" as const,
    recordedMatchMismatch: line.matchStatus === "MATCHED" && !validLedgerMatch,
    matchCount: matches.length,
    documents: matches.slice(0, 5).map(({ document, reasons }) =>
      summarizeDocument(document, originalStatuses.get(document.id) ?? "not-checked", reasons),
    ),
  }));

  const unavailableOriginals = [...originalStatuses].flatMap(([id, status]) => {
    const document = documents.get(id);
    return document && (status === "unavailable" || status === "unreadable")
      ? [summarizeDocument(document, status)]
      : [];
  });

  return {
    statementCount: periodStatements.length,
    movementCount: rows.length,
    linkedCount: rows.filter(({ status }) => status === "linked").length,
    possibleCount: rows.filter(({ status }) => status === "possible").length,
    withoutDocumentCount: rows.filter(({ status }) => status === "no-document").length,
    documentCount: monthDocuments.slice(0, MAX_DOCUMENTS).length,
    originalsChecked: [...originalStatuses.values()].filter((status) => status !== "not-checked").length,
    unavailableOriginals,
    originalReviewLimited: originalStatuses.size < originalIds.size ||
      [...originalStatuses.values()].includes("not-checked"),
    limited: movements.length > MAX_MOVEMENTS || monthDocuments.length > MAX_DOCUMENTS || crossMonthDocuments.length > MAX_DOCUMENTS,
    rows,
    awaitingPayment: awaitingPayment.map((document) => summarizeDocument(document, originalStatuses.get(document.id) ?? "not-checked")),
  };
}

export type SavedDocumentReview = Awaited<ReturnType<typeof reviewSavedDocuments>>;
