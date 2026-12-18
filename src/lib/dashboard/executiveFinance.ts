// Pure presentation calculations: no database connection or external calls.
// Monetary values are native-currency integer hundredths, never converted.
export type MetricName =
  | "received" | "unlinked" | "receiptsWithoutMarkedReconciliation"
  | "confirmedBookingValue" | "confirmedBookingBalance"
  | "supplierBalance" | "supplierOverdue" | "expensePending"
  | "issuedInvoices" | "invoiceRecordedPaid";

export type MetricRow = {
  metric: MetricName;
  currency: string;
  records: string;
  amount: string;
};

export type BankRow = {
  currency: string;
  opening: string;
  stored: string;
  incoming: string;
  outgoing: string;
  mismatch_count: string;
};

export type CurrencyTotal = { currency: string; cents: number };
export type MonetarySummary = {
  values: CurrencyTotal[];
  count: number;
  excluded: number;
};

const validCurrency = (currency: string) => /^[A-Z]{3}$/.test(currency);

function cents(value: string): number | null {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return null;
  const magnitude = Number(match[2] + (match[3] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(magnitude)) return null;
  return match[1] === "-" ? -magnitude : magnitude;
}

function count(value: string): number {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n)) {
    throw new Error("Invalid aggregate count");
  }
  return n;
}

function add(map: Map<string, number>, currency: string, value: number) {
  const total = (map.get(currency) ?? 0) + value;
  if (!Number.isSafeInteger(total)) throw new Error("Unsafe monetary aggregate");
  map.set(currency, total);
}

function sortedTotals(map: Map<string, number>): CurrencyTotal[] {
  return [...map.entries()]
    .sort(([a], [b]) => a === b ? 0 : a === "EUR" ? -1 : b === "EUR" ? 1 : a.localeCompare(b))
    .map(([currency, cents]) => ({ currency, cents }));
}

export function summarizeMetric(rows: MetricRow[], metric: MetricName): MonetarySummary {
  const totals = new Map<string, number>();
  let matching = 0;
  let excluded = 0;
  for (const row of rows) {
    if (row.metric !== metric) continue;
    const records = count(row.records);
    matching += records;
    const value = cents(row.amount);
    if (!validCurrency(row.currency) || value === null) {
      excluded += records;
      continue;
    }
    add(totals, row.currency, value);
  }
  return { values: sortedTotals(totals), count: matching, excluded };
}

export function summarizeBank(rows: BankRow[]) {
  const stored = new Map<string, number>();
  const comparedStored = new Map<string, number>();
  const calculated = new Map<string, number>();
  const differences = new Map<string, number>();
  let excludedFromStored = 0;
  let notCompared = 0;
  let compared = 0;
  let accountsWithDifference = 0;
  for (const row of rows) {
    const current = cents(row.stored);
    if (!validCurrency(row.currency) || current === null) {
      excludedFromStored++;
      notCompared++;
      continue;
    }
    add(stored, row.currency, current);
    const opening = cents(row.opening);
    const incoming = cents(row.incoming);
    const outgoing = cents(row.outgoing);
    if (count(row.mismatch_count) > 0 || opening === null || incoming === null || outgoing === null) {
      notCompared++;
      continue;
    }
    const closing = opening + incoming - outgoing;
    const difference = Math.abs(closing - current);
    if (!Number.isSafeInteger(closing) || !Number.isSafeInteger(difference)) {
      notCompared++;
      continue;
    }
    compared++;
    if (difference !== 0) accountsWithDifference++;
    add(comparedStored, row.currency, current);
    add(calculated, row.currency, closing);
    // Absolute differences per account: opposing discrepancies cannot offset.
    add(differences, row.currency, difference);
  }
  return {
    stored: { values: sortedTotals(stored), count: rows.length, excluded: excludedFromStored },
    comparedStored: sortedTotals(comparedStored),
    calculated: sortedTotals(calculated),
    differences: sortedTotals(differences),
    compared, notCompared, accountsWithDifference,
  };
}

export function formatNativeMoney(value: CurrencyTotal): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: value.currency,
    currencyDisplay: value.currency === "EUR" ? "symbol" : "code",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value.cents / 100);
}
