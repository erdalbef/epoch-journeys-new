import "server-only";

import { db } from "@/lib/db";
import { cents, isExactStatementMatch } from "@/lib/epoch-ai/finance/bankStatementAudit";
import type { accountingMonthDates } from "./statementPaymentMonth";

const MAX_LEDGER_ROWS = 500;

type ReviewMovement = Parameters<typeof isExactStatementMatch>[0] & {
  bankAccountId: string;
  matchStatus: string;
  isValidLedgerMatch: boolean;
};

export async function reviewLedgerStatementCoverage(
  dates: ReturnType<typeof accountingMonthDates>,
  movements: ReviewMovement[],
  accountIdsWithImportedMovements: string[],
  bankAccountId?: string,
) {
  const ledger = await db.bankTransaction.findMany({
    where: { bankAccountId, transactionDate: dates, status: "POSTED", type: { not: "OPENING_BALANCE" } },
    orderBy: [{ transactionDate: "asc" }, { id: "asc" }],
    take: MAX_LEDGER_ROWS + 1,
    select: {
      id: true, transactionDate: true, amount: true, currency: true, direction: true, reference: true,
      description: true, bankAccountId: true, bankAccount: { select: { name: true } },
      statementLine: { select: {
        matchStatus: true, amount: true, currency: true, direction: true,
        bankStatement: { select: { bankAccountId: true, status: true } },
      } },
    },
  });

  const byAccount = new Map<string, ReviewMovement[]>();
  for (const movement of movements) {
    if (movement.isValidLedgerMatch) continue;
    const entries = byAccount.get(movement.bankAccountId) ?? [];
    entries.push(movement);
    byAccount.set(movement.bankAccountId, entries);
  }
  const accountsWithMovements = new Set(accountIdsWithImportedMovements);

  const gaps = ledger.slice(0, MAX_LEDGER_ROWS).flatMap((entry) => {
    const line = entry.statementLine;
    const amount = Number(entry.amount);
    if (line?.matchStatus === "MATCHED" && line.bankStatement.status !== "ARCHIVED" &&
      line.bankStatement.bankAccountId === entry.bankAccountId && line.currency === entry.currency &&
      line.direction === entry.direction && cents(Number(line.amount)) === cents(amount)) return [];

    const matches = (byAccount.get(entry.bankAccountId) ?? []).filter((movement) =>
      movement.matchStatus === "UNMATCHED" && isExactStatementMatch(movement, { ...entry, amount }),
    );
    const finding = line ? "Recorded statement link needs review"
      : matches.length > 0 ? `${matches.length} possible statement movement(s)`
      : accountsWithMovements.has(entry.bankAccountId) ? "No matching statement movement found"
      : "No imported movements for this account in this period";
    return [{
      id: entry.id, date: entry.transactionDate.toISOString().slice(0, 10), amount,
      currency: entry.currency, direction: entry.direction, bankAccountId: entry.bankAccountId,
      account: entry.bankAccount.name, description: entry.description?.slice(0, 220) || entry.reference?.slice(0, 120) || "Bank ledger entry",
      finding,
    }];
  });

  return { gaps, limited: ledger.length > MAX_LEDGER_ROWS };
}
