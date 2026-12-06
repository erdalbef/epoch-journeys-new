import "server-only";

import type { FinanceDocumentType, Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { cents } from "@/lib/epoch-ai/finance/bankStatementAudit";
import { bankStatementFileName } from "./bankStatementFileName";
import { reviewLedgerStatementCoverage } from "./reviewLedgerStatementCoverage";
import { comparePaymentEvidence, normalizeEvidence, type DocumentEvidence } from "./savedDocumentMatching";
import { readReviewDocument, type OriginalReviewStatus } from "./readReviewDocument";
import { accountingMonthDates, accountingMonthDocumentFilter } from "./statementPaymentMonth";

const MAX_MOVEMENTS = 500;
const MAX_DOCUMENTS = 500;
const MAX_ORIGINAL_READS = 30;
const PURCHASE_INVOICE_TYPES = ["SUPPLIER_INVOICE", "EXPENSE_INVOICE", "EXPENSE_RECEIPT"] as const satisfies readonly FinanceDocumentType[];
const INVOICE_TYPES = [...PURCHASE_INVOICE_TYPES, "INVOICE"] as const;
const REVIEWABLE_TYPES = [...INVOICE_TYPES, "SUPPLIER_PAYMENT_PROOF", "CUSTOMER_PAYMENT_PROOF",
  "CUSTOMER_REFUND_PROOF", "BANK_TRANSFER_PROOF", "SUPPLIER_CREDIT_NOTE", "CREDIT_NOTE", "PERSONAL_WITHDRAWAL"] as const;

const documentSelect = {
  id: true, title: true, originalFileName: true, storagePath: true, fileSize: true, type: true, accountingSubcategory: true,
  documentDate: true, referenceNumber: true, accountingCategory: true,
  accountingPeriod: { select: { year: true, month: true } },
  supplier: { select: { name: true } },
  expenseId: true, supplierPayableId: true, supplierPayablePaymentId: true, bankTransactionId: true,
  salesDocumentId: true, paymentId: true, refundId: true,
  payment: { select: { amount: true, currency: true, reference: true } },
  refund: { select: { amount: true, currency: true, reference: true } },
  supplierPayablePayment: { select: { amount: true, currency: true, reference: true } },
  expense: { select: {
    amount: true, grossAmount: true, currency: true, vendorName: true, invoiceDate: true, supplierInvoiceNumber: true,
    paymentReference: true, approvalStatus: true, paymentStatus: true, paymentSource: true,
  } },
  supplierPayable: { select: {
    currency: true, approvedAmount: true, invoiceDate: true, supplierNameSnapshot: true, documentType: true,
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
  const { supplierPayable, expense, salesDocument, bankTransaction, payment, refund, supplierPayablePayment } = document;
  const explicitMovement = bankTransaction ?? payment ?? refund ?? supplierPayablePayment;
  const currency = explicitMovement?.currency ?? supplierPayable?.currency ?? expense?.currency ?? salesDocument?.currency;
  const income = payment || ["CUSTOMER_PAYMENT_PROOF", "INVOICE"].includes(document.type) || salesDocument;
  return {
    currency,
    direction: bankTransaction?.direction ?? (refund ? "OUT" : income && !expense && !supplierPayable ? "IN" : "OUT"),
    amounts: [
      ...(explicitMovement ? [explicitMovement.amount] : [
        supplierPayable?.approvedAmount, expense?.grossAmount ?? expense?.amount, salesDocument?.totalAmount,
        ...supplierPayable?.payments.filter((payment) => payment.currency === currency).map((payment) => payment.amount) ?? [],
      ]),
    ].filter((amount) => amount != null).map(Number),
    names: [supplierPayable?.supplierNameSnapshot ?? null, expense?.vendorName ?? null,
      salesDocument?.recipientCompany ?? null, salesDocument?.recipientName ?? null, document.supplier?.name ?? null],
    references: [document.referenceNumber, supplierPayable?.supplierInvoiceNumber ?? null,
      supplierPayable?.supplierReference ?? null, expense?.supplierInvoiceNumber ?? null,
      expense?.paymentReference ?? null, salesDocument?.documentNumber ?? null, explicitMovement?.reference ?? null,
      ...supplierPayable?.payments.map((payment) => payment.reference) ?? []],
  };
}

function reviewable(document: StoredDocument, eligibleTypes: readonly FinanceDocumentType[]) {
  return eligibleTypes.includes(document.type) &&
    !["CANCELLED", "REJECTED"].includes(document.supplierPayable?.approvalStatus ?? "") &&
    !["CANCELLED", "REJECTED"].includes(document.expense?.approvalStatus ?? "") &&
    document.expense?.paymentStatus !== "CANCELLED" &&
    !["CANCELLED", "DRAFT"].includes(document.salesDocument?.status ?? "");
}

function documentDate(document: StoredDocument) {
  return document.supplierPayable?.invoiceDate ?? document.expense?.invoiceDate ??
    document.salesDocument?.issueDate ?? document.documentDate;
}

function canSuggestBankMatch(document: StoredDocument) {
  return !["CASH", "EMPLOYEES_ACCOUNTABLE_PERSONS", "OWNER_PERSONAL_PAYMENTS"].includes(document.accountingCategory ?? "") &&
    document.type !== "PERSONAL_WITHDRAWAL" &&
    document.expense?.paymentSource !== "EMPLOYEE_PERSONAL" && document.expense?.paymentSource !== "OWNER_PERSONAL" &&
    document.type !== "CREDIT_NOTE" && document.type !== "SUPPLIER_CREDIT_NOTE";
}

function documentSearchReferences(reference: string | null, description: string | null) {
  return [normalizeEvidence(reference), ...normalizeEvidence(description).split(" ")]
    .filter((value) => value.length >= 7 && value.length <= 80 && /\d/.test(value) &&
      !/^\d{8}$/.test(value) && !/^(iban )?[a-z]{2}\d{2} /.test(value));
}

function summarizeDocument(document: StoredDocument, status: OriginalReviewStatus, reasons: string[] = []) {
  const invoiceDate = documentDate(document);
  return {
    id: document.id,
    title: document.title,
    type: document.type,
    provisional: document.type === "SUPPLIER_INVOICE" && (
      ["PROFORMA", "DEPOSIT_INVOICE"].includes(document.supplierPayable?.documentType ?? "") ||
      /\b(?:pro\s?forma|deposit invoice|booking confirmation)\b/.test(normalizeEvidence(
        `${document.title} ${document.originalFileName}`,
      ))
    ),
    originalFileName: document.originalFileName,
    fileSize: document.fileSize,
    invoiceDate: invoiceDate?.toISOString().slice(0, 10) ?? null,
    filingPeriod: document.accountingPeriod,
    original: status,
    reasons,
  };
}

export async function reviewSavedDocuments(
  year: number, month: number, userId: string, financeScope = false,
  { bankAccountId, inspectOriginals = true }: { bankAccountId?: string; inspectOriginals?: boolean } = {},
) {
  const filedInPeriod = { accountingPeriod: { is: { year, month } } };
  const dates = accountingMonthDates(year, month);
  const currency = financeScope ? undefined : "EUR";
  const eligibleTypes = financeScope ? REVIEWABLE_TYPES : INVOICE_TYPES;
  const statementFilter: Prisma.BankStatementWhereInput = financeScope
    ? { bankAccountId, status: { not: "ARCHIVED" }, OR: [
      { accountingPeriod: { is: { year, month } } },
      { accountingPeriodId: null, statementDate: dates },
      { lines: { some: { transactionDate: dates } } },
    ] }
    : { currency, accountingPeriod: { is: { year, month } } };
  const [monthDocuments, periodStatements, movements] = await Promise.all([
    db.financeDocument.findMany({
      where: { OR: [filedInPeriod, accountingMonthDocumentFilter(year, month),
        ...(financeScope ? [{ accountingPeriodId: null, documentDate: dates }] : []),
      ] },
      select: documentSelect,
      orderBy: { id: "asc" },
      take: MAX_DOCUMENTS + 1,
    }),
    db.bankStatement.findMany({
      where: statementFilter,
      select: { id: true, fileName: true, currency: true, bankAccountId: true, bankAccount: { select: { name: true } },
        _count: { select: { lines: { where: { transactionDate: dates } } } },
      },
    }),
    db.bankStatementLine.findMany({
      where: {
        currency,
        transactionDate: dates,
        matchStatus: { not: "IGNORED" },
        bankStatement: financeScope ? { bankAccountId, status: { not: "ARCHIVED" } } : statementFilter,
      },
      select: {
        id: true, bankStatementId: true, amount: true, currency: true, direction: true,
        transactionDate: true, valueDate: true, matchStatus: true, description: true, reference: true,
        bankStatement: { select: { bankAccountId: true } },
        matchedBankTransaction: {
          select: {
            id: true, expenseId: true, amount: true, currency: true, direction: true, status: true, type: true,
            bankAccountId: true, transferGroupId: true, paymentId: true, refundId: true, supplierPayablePaymentId: true,
            expense: { select: { receiptUrl: true, documentUrl: true, category: true } },
            supplierPayablePayment: { select: { payableId: true, proofUrl: true, payable: { select: { documentUrl: true } } } },
            payment: { select: {
              salesDocuments: {
                where: { status: { notIn: ["DRAFT", "CANCELLED"] } },
                select: { id: true, type: true },
              },
            } },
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
      type: { in: [...eligibleTypes] },
      OR: [
        { referenceNumber: { in: [...new Set(references)], mode: "insensitive" } },
        { bankTransactionId: { in: ledger.map(({ id }) => id) } },
        { expenseId: { in: ledger.flatMap(({ expenseId }) => expenseId ? [expenseId] : []) } },
        { paymentId: { in: ledger.flatMap(({ paymentId }) => paymentId ? [paymentId] : []) } },
        { refundId: { in: ledger.flatMap(({ refundId }) => refundId ? [refundId] : []) } },
        { supplierPayablePaymentId: { in: ledger.flatMap(({ supplierPayablePaymentId }) => supplierPayablePaymentId ? [supplierPayablePaymentId] : []) } },
        { supplierPayableId: { in: ledger.flatMap((txn) => txn.supplierPayablePayment?.payableId ? [txn.supplierPayablePayment.payableId] : []) } },
        { salesDocumentId: { in: ledger.flatMap((txn) => txn.payment?.salesDocuments.map(({ id }) => id) ?? []) } },
        { bankTransaction: { is: { currency, OR: [
          { direction: "IN", amount: { in: incoming } }, { direction: "OUT", amount: { in: outgoing } },
        ] } } },
        { expense: { is: { currency, OR: [{ amount: { in: outgoing } }, { grossAmount: { in: outgoing } }] } } },
        { supplierPayable: { is: { currency, OR: [
          { approvedAmount: { in: outgoing } },
          { payments: { some: { currency, amount: { in: outgoing } } } },
        ] } } },
        { salesDocument: { is: { currency, totalAmount: { in: incoming } } } },
      ],
    },
    select: documentSelect,
    orderBy: { id: "asc" },
    take: MAX_DOCUMENTS + 1,
  }) : [];

  const documents = new Map([
    ...monthDocuments.slice(0, MAX_DOCUMENTS), ...crossMonthDocuments.slice(0, MAX_DOCUMENTS),
  ].map((document) => [document.id, document]));
  const evidence = [...documents.values()].filter((document) => reviewable(document, eligibleTypes)).map((document) => ({
    document, evidence: evidenceFor(document),
  }));

  const suggestions = limitedMovements.map((line) => {
    const amount = Number(line.amount);
    const transaction = line.matchedBankTransaction;
    const validLedgerMatch = line.matchStatus === "MATCHED" && transaction?.status === "POSTED" &&
      transaction.type !== "OPENING_BALANCE" && transaction.direction === line.direction &&
      transaction.currency === line.currency && cents(Number(transaction.amount)) === cents(amount) &&
      (!financeScope || transaction.bankAccountId === line.bankStatement.bankAccountId);
    const linked = validLedgerMatch ? evidence.filter(({ document }) =>
      document.bankTransactionId === transaction.id ||
      (document.paymentId && document.paymentId === transaction.paymentId) ||
      (document.refundId && document.refundId === transaction.refundId) ||
      (document.expenseId && document.expenseId === transaction.expenseId) ||
      (document.supplierPayablePaymentId
        ? document.supplierPayablePaymentId === transaction.supplierPayablePaymentId
        : document.type !== "SUPPLIER_PAYMENT_PROOF" && document.supplierPayableId &&
          document.supplierPayableId === transaction.supplierPayablePayment?.payableId) ||
      (document.salesDocumentId && transaction.payment?.salesDocuments.some(({ id }) => id === document.salesDocumentId)),
    ) : [];
    const dateDistance = (document: StoredDocument) => {
      const date = documentDate(document);
      return date ? Math.abs(date.getTime() - line.transactionDate.getTime()) : Number.MAX_SAFE_INTEGER;
    };
    const matches = linked.length > 0 ? linked.map(({ document }) => ({
      document, reasons: ["Saved statement-to-ledger match with a linked document"],
    })) : evidence.flatMap(({ document, evidence: invoice }) => {
      if (financeScope && !canSuggestBankMatch(document)) return [];
      const reasons = comparePaymentEvidence({ ...line, amount }, invoice);
      return reasons.length ? [{ document, reasons }] : [];
    }).sort((a, b) => b.reasons.length - a.reasons.length ||
      dateDistance(a.document) - dateDistance(b.document));
    let evidenceGap: string | null = null;
    let recordHref: string | null = null;
    if (financeScope && validLedgerMatch) {
      const linkedTypes = new Set(linked.map(({ document }) => document.type));
      const salesInvoice = transaction.payment?.salesDocuments.find(({ type }) => type === "INVOICE");
      if ((transaction.type === "SUPPLIER_PAYMENT" || transaction.type === "EXPENSE_PAYMENT") &&
        !PURCHASE_INVOICE_TYPES.some((type) => linkedTypes.has(type))) {
        evidenceGap = "No linked purchase invoice or receipt found.";
        if (transaction.expenseId && (transaction.expense?.receiptUrl || transaction.expense?.documentUrl)) {
          evidenceGap = "An attachment is listed on the expense. Review and link the original in Finance Documents.";
          recordHref = `/admin/finance/expenses/${encodeURIComponent(transaction.expenseId)}`;
        } else if (transaction.supplierPayablePayment?.payable?.documentUrl) {
          evidenceGap = "An attachment is listed on the payable. Review and link the original in Finance Documents.";
          recordHref = `/admin/supplier-payables/${encodeURIComponent(transaction.supplierPayablePayment.payableId)}`;
        }
      } else if (transaction.type === "CUSTOMER_RECEIPT" && !linkedTypes.has("INVOICE") &&
        !linked.some(({ document }) => document.accountingSubcategory === "Customer Advances")) {
        evidenceGap = salesInvoice ? "A sales invoice exists. Check for its linked Finance document."
          : "Check for a revenue document or customer advance record.";
        if (salesInvoice) recordHref = `/admin/finance/sales-documents/${encodeURIComponent(salesInvoice.id)}`;
        else if (transaction.paymentId) recordHref = `/admin/payments/${encodeURIComponent(transaction.paymentId)}`;
      } else if (transaction.type === "REFUND" && !linkedTypes.has("CUSTOMER_REFUND_PROOF")) {
        evidenceGap = "No linked refund proof found.";
      }
    }
    const internalTransfer = financeScope && validLedgerMatch && !!transaction.transferGroupId &&
      (transaction.type === "TRANSFER_IN" || transaction.type === "TRANSFER_OUT");
    return { line, amount, matches, confirmed: linked.length > 0, validLedgerMatch, evidenceGap, internalTransfer, recordHref };
  });

  const linkedIds = new Set(suggestions.filter(({ confirmed }) => confirmed)
    .flatMap(({ matches }) => matches.map(({ document }) => document.id)));
  const metadataMatchIds = new Set(suggestions.filter(({ confirmed }) => !confirmed)
    .flatMap(({ matches }) => matches.map(({ document }) => document.id)));
  const originalIds = new Set([
    ...linkedIds, ...metadataMatchIds, ...monthDocuments.slice(0, MAX_DOCUMENTS).map(({ id }) => id),
  ]);
  const originals = inspectOriginals ? [...originalIds].slice(0, MAX_ORIGINAL_READS) : [];
  const coverage = financeScope ? await reviewLedgerStatementCoverage(dates, suggestions.map(({ line, amount, validLedgerMatch }) => ({
    ...line, amount, bankAccountId: line.bankStatement.bankAccountId, isValidLedgerMatch: validLedgerMatch,
  })), periodStatements.filter((statement) => statement._count.lines > 0).map(({ bankAccountId }) => bankAccountId), bankAccountId) : null;

  // Identifiers are sufficient to audit the access. File content and bank details stay out of logs.
  console.info("EPOCH_ACCOUNTING_DOCUMENT_REVIEW", JSON.stringify({
    userId, year, month, statementIds: periodStatements.map(({ id }) => id),
    documentIds: [...documents.keys()], originalReadIds: originals,
  }));

  const originalStatuses = new Map<string, OriginalReviewStatus>();
  const originalTexts = new Map<string, string>();
  const stopAt = Date.now() + 38_000;
  for (let offset = 0; offset < originals.length && Date.now() < stopAt; offset += 6) {
    await Promise.all(originals.slice(offset, offset + 6).map(async (id) => {
      const document = documents.get(id);
      if (!document) return;
      const references = evidenceFor(document).references;
      const status = financeScope
        ? await readReviewDocument(document, references, (text) => originalTexts.set(id, text.slice(0, 120_000)))
        : await readReviewDocument(document, references);
      originalStatuses.set(id, status);
    }));
  }

  const originalsWithEvidence = evidence.filter(({ document }) =>
    originalTexts.has(document.id) && canSuggestBankMatch(document),
  );
  for (const suggestion of suggestions) {
    if (suggestion.matches.length || suggestion.internalTransfer || originalTexts.size === 0) continue;
    const { line, amount } = suggestion;
    const references = documentSearchReferences(line.reference, line.description);
    if (!references.length) continue;
    suggestion.matches = originalsWithEvidence.flatMap(({ document, evidence: metadata }) => {
      const text = originalTexts.get(document.id) ?? "";
      const matchedReferences = references.filter((reference) => text.includes(` ${reference} `));
      if (!matchedReferences.length || !comparePaymentEvidence({ ...line, amount }, {
        ...metadata, references: matchedReferences,
      }).length) return [];
      return [{ document, reasons: ["A statement reference appears in the saved original"] }];
    });
  }

  const possibleIds = new Set(suggestions.filter(({ confirmed }) => !confirmed)
    .flatMap(({ matches }) => matches.map(({ document }) => document.id)));
  const awaitingPayment = monthDocuments.slice(0, MAX_DOCUMENTS).filter((document) =>
    reviewable(document, eligibleTypes) && !linkedIds.has(document.id) && !possibleIds.has(document.id) &&
    (!financeScope || INVOICE_TYPES.some((type) => type === document.type) && canSuggestBankMatch(document) &&
      !["EMPLOYEES_ACCOUNTABLE_PERSONS", "OWNER_PERSONAL_PAYMENTS"].includes(document.accountingCategory ?? "")),
  );

  const rows = suggestions.map(({ line, amount, matches, confirmed, validLedgerMatch, evidenceGap, internalTransfer, recordHref }) => ({
    id: line.id, statementId: line.bankStatementId, date: line.transactionDate.toISOString().slice(0, 10),
    valueDate: line.valueDate?.toISOString().slice(0, 10) ?? null, reference: line.reference,
    description: bankAccountId ? line.description || "Bank movement" : line.description?.slice(0, 220) ||
      line.reference?.slice(0, 120) || "Bank movement",
    movementKind: !validLedgerMatch ? null : internalTransfer ? "internal-transfer" as const
      : line.matchedBankTransaction?.expense?.category === "BANK_FEES" ? "bank-fee" as const
      : confirmed && matches.some(({ document }) => document.type === "PERSONAL_WITHDRAWAL" ||
        document.accountingCategory === "OWNER_PERSONAL_PAYMENTS") ? "personal" as const
      : confirmed && matches.some(({ document }) => document.accountingCategory === "CASH" ||
        document.accountingCategory === "EMPLOYEES_ACCOUNTABLE_PERSONS" ||
        document.accountingSubcategory === "Customer Advances") ? "cash-or-advance" as const : null,
    amount, currency: line.currency, direction: line.direction,
    status: confirmed ? "linked" as const : internalTransfer ? "internal-transfer" as const
      : matches.length ? "possible" as const : "no-document" as const,
    evidenceGap,
    recordHref,
    recordedMatchMismatch: line.matchStatus === "MATCHED" && !validLedgerMatch,
    matchCount: matches.length,
    documents: (bankAccountId && confirmed ? matches : matches.slice(0, 5)).map(({ document, reasons }) =>
      summarizeDocument(document, originalStatuses.get(document.id) ?? "not-checked", reasons),
    ),
  }));

  const unavailableOriginals = [...originalStatuses].flatMap(([id, status]) => {
    const document = documents.get(id);
    return document && (status === "unavailable" || status === "unreadable")
      ? [summarizeDocument(document, status)]
      : [];
  });

  const activityByAccount = new Set(periodStatements.filter((statement) => statement._count?.lines > 0)
    .map(({ bankAccountId }) => bankAccountId));
  const statementsWithoutMovements = financeScope ? periodStatements.filter((statement) =>
    !activityByAccount.has(statement.bankAccountId) && /\.pdf$/i.test(bankStatementFileName(statement.fileName)),
  ).map(({ id, bankAccount, currency }) => ({ id, account: bankAccount.name, currency })) : [];
  return {
    coverage,
    statementsWithoutMovements,
    statementCount: periodStatements.length,
    movementCount: rows.length,
    linkedCount: rows.filter(({ status }) => status === "linked").length,
    possibleCount: rows.filter(({ status }) => status === "possible").length,
    withoutDocumentCount: rows.filter(({ status }) => status === "no-document").length,
    documentCount: monthDocuments.slice(0, MAX_DOCUMENTS).length,
    originalsChecked: [...originalStatuses.values()].filter((status) => status !== "not-checked").length,
    unavailableOriginals,
    originalReviewLimited: inspectOriginals && (originalStatuses.size < originalIds.size ||
      [...originalStatuses.values()].includes("not-checked")),
    limited: movements.length > MAX_MOVEMENTS || monthDocuments.length > MAX_DOCUMENTS || crossMonthDocuments.length > MAX_DOCUMENTS,
    rows,
    awaitingPayment: awaitingPayment.map((document) => summarizeDocument(document, originalStatuses.get(document.id) ?? "not-checked")),
  };
}

export type SavedDocumentReview = Awaited<ReturnType<typeof reviewSavedDocuments>>;
