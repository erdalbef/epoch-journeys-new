import { parseBankMovements } from "./parseBankMovements";

export const BANK_PREVIEW_FILE_BYTES = 4 * 1024 * 1024;
export const BANK_PREVIEW_MAX_ROWS = 500;
export const BANK_PREVIEW_MAX_EXISTING = 5000;
export const BANK_PREVIEW_MAX_STATEMENTS = 100;

export type PreviewLine = {
  date: string;
  valueDate: string | null;
  reference: string;
  direction: "IN" | "OUT";
  cents: number;
  currency: string;
};
export type ExistingLine = { reference: string | null; transactionDate: Date; valueDate: Date | null; direction: string; amount: { toString(): string }; currency: string };
export type ExistingStatement = { id: string; status: string; _count: { lines: number } };
export type BankMovementPreview = ReturnType<typeof summarizeBankMovementPreview> & { accountId: string; month: string; sha256: string };
export function parsePreviewMonth(month: string) {
  if (!/^(20\d{2}|2100)-(0[1-9]|1[012])$/.test(month)) throw new Error("Choose a valid accounting month.");
  const [year, monthNumber] = month.split("-").map(Number);
  const start = new Date(Date.UTC(year, monthNumber - 1, 1));
  const end = new Date(Date.UTC(year, monthNumber, 1));
  return { year, monthNumber, start, end, statementDate: new Date(end.getTime() - 1) };
}
export function parsePreviewBalance(value: string): number | null {
  if (value === "") return null;
  if (!/^-?\d{1,10}(?:\.\d{1,2})?$/.test(value)) throw new Error("Enter a balance with up to two decimal places, or leave it blank.");
  const [euros, decimals = ""] = value.replace(/^-/, "").split(".");
  const result = Number(euros) * 100 + Number(decimals.padEnd(2, "0"));
  if (!Number.isSafeInteger(result)) throw new Error("Balance exceeds the supported range.");
  return value.startsWith("-") ? -result : result;
}
function referenceKey(reference: string | null): string {
  return (reference ?? "").trim().toLowerCase();
}
function exactCents(value: { toString(): string }): number {
  const raw = value.toString();
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(raw)) throw new Error("Movement amounts must be positive EUR precision values (up to two decimal places).");
  const parsed = parsePreviewBalance(raw);
  if (parsed == null || parsed <= 0) throw new Error("Movement amounts must be positive.");
  return parsed;
}
const iso = (value: Date) => value.toISOString().slice(0, 10);

export function parsePreviewMovementFile(buffer: Buffer, extension: string, currency: string, month: string): PreviewLine[] {
  const { statementDate } = parsePreviewMonth(month);
  const lines = parseBankMovements(buffer, extension, currency, statementDate);
  if (lines.length > BANK_PREVIEW_MAX_ROWS) throw new Error("Preview at most 500 movements per file. Split larger files by period.");
  return lines.map(line => {
    const reference = referenceKey(line.reference);
    if (reference.length > 150) throw new Error("A bank reference exceeds 150 characters.");
    return { date: iso(line.transactionDate), valueDate: line.valueDate ? iso(line.valueDate) : null,
      reference, direction: line.direction, cents: exactCents(line.amount), currency: line.currency };
  });
}
export function summarizeBankMovementPreview(input: {
  lines: readonly PreviewLine[];
  existing: readonly ExistingLine[];
  statements: readonly ExistingStatement[];
  month: string;
  openingCents: number | null;
  closingCents: number | null;
  periodStatus: string | null;
}) {
  const { lines, existing, statements, month, openingCents, closingCents, periodStatus } = input;
  if (existing.length > BANK_PREVIEW_MAX_EXISTING || statements.length > BANK_PREVIEW_MAX_STATEMENTS) throw new Error("Existing records exceed the safe preview scope. Review in smaller supervised batches.");
  const keys = new Map<string, number>();
  for (const line of lines) if (line.reference) keys.set(line.reference, (keys.get(line.reference) ?? 0) + 1);
  const existingByRef = new Map<string, ExistingLine[]>();
  for (const line of existing) {
    const key = referenceKey(line.reference);
    if (!key || !keys.has(key)) continue;
    const group = existingByRef.get(key) ?? [];
    group.push(line); existingByRef.set(key, group);
  }
  let exactExisting = 0, conflictingExisting = 0, missingReference = 0, outsideMonth = 0, valueDateOutsideMonth = 0;
  let credits = 0, debits = 0;
  const affectedReferences: string[] = [];
  for (const line of lines) {
    if (!line.reference) missingReference++;
    if (!line.date.startsWith(month + "-")) outsideMonth++;
    if (line.valueDate && !line.valueDate.startsWith(month + "-")) valueDateOutsideMonth++;
    if (line.direction === "IN") credits += line.cents; else debits += line.cents;
    const matches = existingByRef.get(line.reference) ?? [];
    if (!matches.length) continue;
    const same = (row: ExistingLine) => {
      try {
        const sameDate = [iso(row.transactionDate), row.valueDate && iso(row.valueDate)].some(date => date === line.date || (date && date === line.valueDate));
        return sameDate && row.direction === line.direction && row.currency === line.currency && exactCents(row.amount) === line.cents;
      } catch { return false; }
    };
    if (matches.length === 1 && same(matches[0])) exactExisting++;
    else conflictingExisting++;
    if (affectedReferences.length < 30) affectedReferences.push(line.reference);
  }
  const repeatedReferences = Array.from(keys.values()).filter(count => count > 1).length;
  const movementStatements = statements.filter(statement => statement._count.lines > 0).length;
  const evidenceOnlyStatements = statements.length - movementStatements;
  const calculatedClosingCents = openingCents == null ? null : openingCents + credits - debits;
  const balanceStatus = calculatedClosingCents == null || closingCents == null ? "NOT_PROVIDED"
    : calculatedClosingCents === closingCents ? "MATCH" : "MISMATCH";
  const blockers: string[] = [];
  if (periodStatus === "CLOSED") blockers.push("The accounting period is closed.");
  if (movementStatements) blockers.push("Movement records already exist for this account and period.");
  if (repeatedReferences) blockers.push("Duplicate bank references within the selected file.");
  if (missingReference) blockers.push("One or more movements have no bank reference.");
  if (outsideMonth) blockers.push("One or more transaction dates fall outside the selected accounting month.");
  if (valueDateOutsideMonth) blockers.push("Value dates cross the accounting cutoff. Review the original statement and date basis.");
  if (exactExisting || conflictingExisting) blockers.push("Bank references overlap with existing statement lines. Review before importing.");
  if (balanceStatus !== "MATCH") blockers.push(balanceStatus === "NOT_PROVIDED" ? "Opening and closing balances are required for reconciliation." : "Opening balance plus credits minus debits does not equal the supplied closing balance.");
  return { count: lines.length, creditCents: credits, debitCents: debits, openingCents, closingCents, calculatedClosingCents,
    balanceStatus, periodStatus: periodStatus ?? "NOT_CREATED", movementStatements, evidenceOnlyStatements,
    exactExisting, conflictingExisting, missingReference, repeatedReferences, outsideMonth, valueDateOutsideMonth, affectedReferences,
    referenceKeys: Array.from(keys.keys()), blockers, status: blockers.length ? "REVIEW_REQUIRED" : "READY_FOR_FURTHER_REVIEW" };
}
