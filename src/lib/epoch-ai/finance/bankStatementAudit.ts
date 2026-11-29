type Entry = {
  id: string;
  amount: number;
  currency: string;
  direction: string;
  transactionDate: Date | string;
  reference: string | null;
};

type StatementLine = Entry & {
  matchStatus: string;
  matchedBankTransactionId: string | null;
  matchedBankTransaction: (Entry & { status: string; type: string }) | null;
};

type LedgerEntry = Entry & {
  statementLine: { id: string } | null;
};

export function cents(value: number) {
  return Math.round(value * 100);
}

function sameAmount(line: Entry, transaction: Entry) {
  return line.direction === transaction.direction &&
    line.currency === transaction.currency &&
    cents(line.amount) === cents(transaction.amount);
}

function reference(entry: Entry) {
  return entry.reference?.trim().toLowerCase() || "";
}

function withinMatchingWindow(line: Entry, transaction: Entry) {
  return Math.abs(
    new Date(line.transactionDate).getTime() - new Date(transaction.transactionDate).getTime(),
  ) <= 3 * 86_400_000;
}

export function isExactStatementMatch(line: Entry, transaction: Entry) {
  return sameAmount(line, transaction) && withinMatchingWindow(line, transaction) &&
    (!line.reference || !transaction.reference || reference(line) === reference(transaction));
}

export function auditBankStatement<TLine extends StatementLine, TLedger extends LedgerEntry>(
  lines: readonly TLine[],
  ledger: readonly TLedger[],
  previousStatementDate: string | null,
) {
  const available = ledger.filter((entry) => entry.statementLine === null);
  const unmatched = lines.filter((line) => line.matchStatus === "UNMATCHED");
  const candidateIdsByLine = new Map(unmatched.map((line) => [
    line.id,
    available.filter((entry) => isExactStatementMatch(line, entry)).map((entry) => entry.id),
  ]));
  const demand = new Map<string, number>();
  for (const ids of candidateIdsByLine.values()) {
    for (const id of ids) demand.set(id, (demand.get(id) ?? 0) + 1);
  }

  const issues = lines.flatMap((line) => {
    if (line.matchStatus === "IGNORED") return [];
    if (line.matchStatus === "MATCHED") {
      const matched = line.matchedBankTransaction;
      const valid = matched && matched.id === line.matchedBankTransactionId &&
        matched.status === "POSTED" && matched.type !== "OPENING_BALANCE" && sameAmount(line, matched);
      return valid ? [] : [{ line, finding: "Recorded match disagrees with the bank ledger." }];
    }

    const candidates = candidateIdsByLine.get(line.id) ?? [];
    if (candidates.length > 1 || candidates.some((id) => (demand.get(id) ?? 0) > 1)) {
      return [{ line, finding: "Competing matches or a possible duplicate. Review both records." }];
    }
    if (candidates.length === 1) {
      return [{ line, finding: "One possible match in the bank ledger." }];
    }
    if (ledger.some((entry) => entry.statementLine && isExactStatementMatch(line, entry))) {
      return [{ line, finding: "A possible match is already linked to another statement line." }];
    }
    const sameReference = reference(line) && available.some((entry) =>
      reference(entry) === reference(line) && withinMatchingWindow(line, entry),
    );
    return [{ line, finding: sameReference
      ? "The same reference has a different amount, direction, or currency."
      : "No matching ledger entry found in this statement period." }];
  });

  // A first import has no previous closing date. Use its earliest imported
  // line to avoid flagging ledger transactions from before the statement.
  const earliestLine = lines.reduce((earliest, line) =>
    Math.min(earliest, new Date(line.transactionDate).getTime()), Infinity);
  const unlinkedLedger = available.filter((entry) => !demand.has(entry.id) &&
    (previousStatementDate !== null || new Date(entry.transactionDate).getTime() >= earliestLine));

  return { issues, unlinkedLedger };
}
