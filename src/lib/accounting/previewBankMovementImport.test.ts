import { describe, expect, it } from "vitest";
import { parsePreviewBalance, parsePreviewMonth, parsePreviewMovementFile, summarizeBankMovementPreview, type PreviewLine, type ExistingLine } from "./previewBankMovementImport";
const lines: PreviewLine[] = [
  { reference: "a", date: "2026-03-01", valueDate: "2026-03-01", currency: "EUR", direction: "IN", cents: 2000 },
  { reference: "b", date: "2026-03-02", valueDate: null, currency: "EUR", direction: "OUT", cents: 100 },
];
const base = { lines, month: "2026-03", openingCents: 10000, closingCents: 11900, periodStatus: "OPEN", existing: [], statements: [] };
const summary = (overrides: Partial<Parameters<typeof summarizeBankMovementPreview>[0]> = {}) => summarizeBankMovementPreview({ ...base, ...overrides });
const existing: ExistingLine = { reference: " A ", transactionDate: new Date("2026-03-01"), valueDate: null, currency: "EUR", direction: "IN", amount: "20.00" };
describe("read-only bank movement preview", () => {
  it("parses actual CSV using existing movement parser, integer cents and dates", () => {
    const parsed = parsePreviewMovementFile(Buffer.from("Date,Value Date,Reference,Debit,Credit\n2026-03-01,2026-03-01,A,,20\n2026-03-02,,b,1.00,"), ".csv", "EUR", "2026-03");
    expect(parsed).toEqual(lines);
    expect(summary({ lines: parsed })).toMatchObject({ count: 2, creditCents: 2000, debitCents: 100, balanceStatus: "MATCH", status: "READY_FOR_FURTHER_REVIEW" });
  });
  it("rejects invalid date month and balances without rounding", () => {
    expect(parsePreviewMonth("2026-03").statementDate.toISOString()).toBe("2026-03-31T23:59:59.999Z");
    expect(parsePreviewBalance("-12.3")).toBe(-1230);
    expect(parsePreviewBalance("")).toBeNull();
    for (const value of ["1.001", "NaN", "1,000.00", "100000000000"]) expect(() => parsePreviewBalance(value)).toThrow();
    expect(() => parsePreviewMonth("2026-13")).toThrow();
  });
  it("rejects fractional-cent amounts", () => {
    expect(() => parsePreviewMovementFile(Buffer.from("Date,Reference,Debit\n2026-03-01,a,1.001"), ".csv", "EUR", "2026-03")).toThrow();
  });
  it("distinguishes exact existing reference, conflict, multiple existing rows and missing reference", () => {
    expect(summary({ existing: [existing] })).toMatchObject({ exactExisting: 1, conflictingExisting: 0, status: "REVIEW_REQUIRED" });
    expect(summary({ existing: [{ ...existing, amount: "21.00" }] })).toMatchObject({ exactExisting: 0, conflictingExisting: 1 });
    expect(summary({ existing: [existing, existing] })).toMatchObject({ exactExisting: 0, conflictingExisting: 1 });
    expect(summary({ lines: [{ ...lines[0], reference: "" }, lines[1]] })).toMatchObject({ missingReference: 1, status: "REVIEW_REQUIRED" });
  });
  it("detects duplicate in file regardless of amounts and mismatched date cutoffs", () => {
    expect(summary({ lines: [lines[0], { ...lines[1], reference: "a" }] })).toMatchObject({ repeatedReferences: 1, status: "REVIEW_REQUIRED" });
    expect(summary({ lines: [lines[0], { ...lines[1], date: "2026-04-01" }] })).toMatchObject({ outsideMonth: 1, status: "REVIEW_REQUIRED" });
    expect(summary({ lines: [lines[0], { ...lines[1], valueDate: "2026-04-01" }] })).toMatchObject({ valueDateOutsideMonth: 1, status: "REVIEW_REQUIRED" });
  });
  it("requires exact balances; missing or different balances block", () => {
    expect(summary({ closingCents: null })).toMatchObject({ balanceStatus: "NOT_PROVIDED", status: "REVIEW_REQUIRED" });
    expect(summary({ closingCents: 11899 })).toMatchObject({ balanceStatus: "MISMATCH", status: "REVIEW_REQUIRED" });
  });
  it("preserves evidence-only statement rows but refuses period with movement or closed period", () => {
    expect(summary({ statements: [{ id: "pdf", status: "IMPORTED", _count: { lines: 0 } }] })).toMatchObject({ evidenceOnlyStatements: 1, movementStatements: 0, status: "READY_FOR_FURTHER_REVIEW" });
    expect(summary({ statements: [{ id: "csv", status: "IMPORTED", _count: { lines: 10 } }] })).toMatchObject({ movementStatements: 1, status: "REVIEW_REQUIRED" });
    expect(summary({ periodStatus: "CLOSED" })).toMatchObject({ status: "REVIEW_REQUIRED" });
  });
  it("fails closed when existing account history exceeds the read limit", () => {
    expect(() => summary({ existing: Array.from({ length: 5001 }, () => existing) })).toThrow("safe preview scope");
  });
});
