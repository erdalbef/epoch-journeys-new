import "server-only";

import { comparePaymentEvidence } from "@/lib/accounting/savedDocumentMatching";
import { db } from "@/lib/db";
import type { FinanceDocumentAssessment } from "./assessFinanceDocument";

type DocumentFields = Pick<FinanceDocumentAssessment,
  "amount" | "currency" | "documentDate" | "reference" | "counterparty" | "uploadType">;

const SEARCH_DAYS = 366;
const CANDIDATE_LIMIT = 150;
const incomingTypes = ["INVOICE", "CUSTOMER_PAYMENT_PROOF", "SUPPLIER_CREDIT_NOTE"];
const outgoingTypes = [
  "SUPPLIER_INVOICE", "EXPENSE_INVOICE", "EXPENSE_RECEIPT",
  "SUPPLIER_PAYMENT_PROOF", "CUSTOMER_REFUND_PROOF",
];

export async function findDocumentBankCandidates(document: DocumentFields) {
  const amount = Number(document.amount);
  const date = new Date(document.documentDate ?? "");
  const type = document.uploadType ?? "";
  const direction = incomingTypes.includes(type) ? "IN" : outgoingTypes.includes(type) ? "OUT" : null;
  if (!direction || !Number.isFinite(date.getTime()) || !Number.isFinite(amount) || amount <= 0 ||
    amount > 9_999_999_999.99 || !document.currency || (!document.reference && !document.counterparty)) {
    return { candidates: [], limited: false };
  }

  const span = SEARCH_DAYS * 86_400_000;
  const rows = await db.bankStatementLine.findMany({
    where: {
      amount, currency: document.currency, direction, matchStatus: { not: "IGNORED" },
      transactionDate: { gte: new Date(date.getTime() - span), lte: new Date(date.getTime() + span) },
      bankStatement: { status: { not: "ARCHIVED" } },
    },
    orderBy: [{ transactionDate: "desc" }, { id: "asc" }],
    take: CANDIDATE_LIMIT + 1,
    select: {
      id: true, bankStatementId: true, transactionDate: true, currency: true, direction: true,
      reference: true, description: true, bankStatement: { select: { bankAccount: { select: { name: true } } } },
    },
  });
  const matches = rows.slice(0, CANDIDATE_LIMIT).flatMap((row) => {
    const reasons = comparePaymentEvidence({ ...row, amount }, {
      direction, currency: document.currency ?? undefined, amounts: [amount],
      references: [document.reference], names: [document.counterparty],
    });
    return reasons.length ? [{
      id: row.id, statementId: row.bankStatementId, reference: row.reference?.slice(0, 120) ?? null,
      account: row.bankStatement.bankAccount.name, date: row.transactionDate.toISOString().slice(0, 10),
      amount, currency: row.currency, reasons,
    }] : [];
  });
  matches.sort((a, b) => b.reasons.length - a.reasons.length ||
    Math.abs(date.getTime() - new Date(a.date).getTime()) - Math.abs(date.getTime() - new Date(b.date).getTime()));
  return { candidates: matches.slice(0, 8), limited: rows.length > CANDIDATE_LIMIT || matches.length > 8 };
}
