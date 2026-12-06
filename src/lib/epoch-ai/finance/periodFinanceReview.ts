import type { SavedDocumentReview } from "@/lib/accounting/reviewSavedDocuments";
import { cents } from "./bankStatementAudit";

export type ReviewedMovement = SavedDocumentReview["rows"][number];

export function movementEvidence(row: ReviewedMovement) {
  if (row.recordedMatchMismatch) return "Ledger link differs";
  if (row.movementKind === "internal-transfer" || row.status === "internal-transfer") return "Internal transfer";
  if (row.movementKind === "bank-fee") return "Bank fee";
  if (row.movementKind === "personal") return "Owner or personal movement";
  if (row.movementKind === "cash-or-advance") return "Cash or advance";
  if (row.status === "possible") return "Possible match";
  if (row.status !== "linked") return "No linked evidence";
  if (row.evidenceGap) return "Linked evidence needs review";
  const businessDocument = row.documents.some(({ type, provisional }) => !provisional && (row.direction === "OUT"
    ? ["SUPPLIER_INVOICE", "EXPENSE_INVOICE", "EXPENSE_RECEIPT", "CUSTOMER_REFUND_PROOF"].includes(type)
    : ["INVOICE", "SUPPLIER_CREDIT_NOTE", "CREDIT_NOTE"].includes(type)));
  if (businessDocument) return "Business evidence linked";
  return row.documents.some(({ provisional }) => provisional) ? "Pro forma or deposit evidence" : "Payment or other proof only";
}

export function movementReferenceKey(row: ReviewedMovement) {
  const reference = row.reference?.trim().toLowerCase();
  return reference ? JSON.stringify([reference, row.date, row.direction, row.currency, cents(row.amount)]) : null;
}

export function repeatedMovementIds(rows: ReviewedMovement[]) {
  const best = new Map<string, ReviewedMovement>();
  const hasRecordedEvidence = (row: ReviewedMovement) => row.status === "linked" && !row.recordedMatchMismatch;
  for (const row of rows) {
    const key = movementReferenceKey(row);
    if (!key) continue;
    const prior = best.get(key);
    if (!prior || (!hasRecordedEvidence(prior) && hasRecordedEvidence(row))) best.set(key, row);
  }
  return new Set(rows.flatMap((row) => {
    const key = movementReferenceKey(row);
    return key && best.get(key)?.statementId !== row.statementId ? [row.id] : [];
  }));
}

export function summarizeFinancePeriod(
  reviews: { month: number; review: Pick<SavedDocumentReview, "rows" | "statementCount" | "limited" | "coverage"> }[],
  currency: string,
) {
  const repeatedIds = repeatedMovementIds(reviews.flatMap(({ review }) => review.rows));
  const groups = new Map<string, { count: number; cents: number }>();
  const exceptions: { row: ReviewedMovement; label: string }[] = [];
  let repeatCount = 0;

  const months = reviews.map(({ month, review }) => {
    let inflow = 0;
    let outflow = 0;
    let movements = 0;
    let repeated = 0;
    const foreignCurrencyCount = review.rows.filter((row) => row.currency !== currency).length;
    for (const row of review.rows) {
      if (row.currency !== currency) continue;
      const amount = cents(row.amount);
      // A reference must agree with the booking date, amount and direction to
      // count as the same imported movement across different statements.
      if (repeatedIds.has(row.id)) {
        repeated += 1;
        repeatCount += 1;
        exceptions.push({ row, label: "Repeated import" });
        continue;
      }

      movements += 1;
      if (row.direction === "IN") inflow += amount;
      else outflow += amount;

      const label = movementEvidence(row);
      if (label !== "Business evidence linked" && label !== "Internal transfer" && label !== "Bank fee") {
        exceptions.push({ row, label });
      }
      if (row.direction !== "OUT") continue;
      const group = groups.get(label) ?? { cents: 0, count: 0 };
      group.count += 1;
      group.cents += amount;
      groups.set(label, group);
    }

    return {
      month, inflow, outflow, movements, repeated, foreignCurrencyCount,
      statementCount: review.statementCount,
      ledgerGaps: review.coverage?.gaps.length ?? 0,
      limited: review.limited || Boolean(review.coverage?.limited),
    };
  });

  return {
    months, repeatCount,
    inflow: months.reduce((sum, item) => sum + item.inflow, 0),
    outflow: months.reduce((sum, item) => sum + item.outflow, 0),
    groups: [...groups.entries()].map(([label, totals]) => ({ label, ...totals }))
      .sort((a, b) => b.cents - a.cents),
    exceptions: exceptions.sort((a, b) => b.row.amount - a.row.amount).slice(0, 12),
  };
}

function parseCents(value: string, negative = false): number | null {
  const text = value.trim();
  if (!/^-?\d{1,9}(?:\.\d{1,2})?$/.test(text) || (!negative && text.startsWith("-"))) return null;
  return cents(Number(text));
}

export function calculateTaxScenarios(input: {
  taxableResult: string;
  supplierCostsAtRisk: string;
  cashAndAdvanceCostsAtRisk: string;
  rate: string;
  prepayments: string;
}) {
  const base = parseCents(input.taxableResult, true);
  const supplier = parseCents(input.supplierCostsAtRisk);
  const cash = parseCents(input.cashAndAdvanceCostsAtRisk);
  const rate = parseCents(input.rate);
  const prepaid = parseCents(input.prepayments);
  if (base === null || supplier === null || cash === null || rate === null ||
    rate > 10_000 || prepaid === null) return null;

  return [
    { label: "Both cost groups allowed", addBack: 0 },
    { label: "Supplier costs allowed, cash costs disallowed", addBack: cash },
    { label: "Both cost groups disallowed", addBack: supplier + cash },
  ].map(({ label, addBack }) => {
    const taxableResult = base + addBack;
    const grossTax = Math.round(Math.max(0, taxableResult) * rate / 10_000);
    return { label, addBack, taxableResult, grossTax, balance: Math.max(0, grossTax - prepaid) };
  });
}
