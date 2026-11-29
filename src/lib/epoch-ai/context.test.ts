import { beforeEach, describe, expect, it, vi } from "vitest";

const { quote, accountingPeriod, expense, bankStatementLine, financeDocument } = vi.hoisted(() => ({
  quote: { findUnique: vi.fn(), findMany: vi.fn() },
  accountingPeriod: { findUnique: vi.fn(), findMany: vi.fn() },
  expense: { count: vi.fn() },
  bankStatementLine: { count: vi.fn() },
  financeDocument: { count: vi.fn(), findMany: vi.fn() },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { quote, accountingPeriod, expense, bankStatementLine, financeDocument } }));

import { findEpochAiRecords, loadEpochAiContext } from "./context";

const draft = {
  id: "quote-1", title: null, quoteReference: null, quoteNumber: 7,
  status: "DRAFT", destination: "Sarajevo", tour: { title: "Balkans Pilgrimage" },
};

describe("Epoch AI quotation lookup", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    quote.findMany.mockResolvedValue([draft]);
  });

  it("shows recent saved quotes when the search is blank", async () => {
    expect(await findEpochAiRecords("quote", " ")).toEqual([
      { id: "quote-1", label: "#7 · Balkans Pilgrimage", detail: "Sarajevo · DRAFT" },
    ]);
    expect(quote.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: undefined,
      orderBy: [{ updatedAt: "desc" }, { quoteNumber: "desc" }],
      take: 10,
    }));
  });

  it.each(["7", "#7", "Quote #7"])("finds the displayed quotation number %s", async (query) => {
    quote.findUnique.mockResolvedValue(draft);
    expect(await findEpochAiRecords("quote", query)).toHaveLength(1);
    expect(quote.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { quoteNumber: 7 } }));
    expect(quote.findMany).not.toHaveBeenCalled();
  });

  it("searches the linked tour title even when the quote uses a different title", async () => {
    await findEpochAiRecords("quote", "  Balkans  ");
    expect(quote.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { OR: expect.arrayContaining([
        { tour: { is: { title: { contains: "Balkans", mode: "insensitive" } } } },
        { destination: { contains: "Balkans", mode: "insensitive" } },
      ]) },
    }));
    expect(quote.findUnique).not.toHaveBeenCalled();
  });
});

describe("Epoch AI accounting month review", () => {
  beforeEach(() => vi.resetAllMocks());

  it("finds the requested month and rejects invalid search dates", async () => {
    accountingPeriod.findMany.mockResolvedValue([{ id: "period-1", year: 2026, month: 9, status: "REVIEW" }]);

    expect(await findEpochAiRecords("accounting", "2026-09")).toEqual([
      { id: "period-1", label: "2026-09", detail: "REVIEW" },
    ]);
    expect(accountingPeriod.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { year: 2026, month: 9 } }));
    expect(await findEpochAiRecords("accounting", "2026-13")).toEqual([]);
    expect(accountingPeriod.findMany).toHaveBeenCalledTimes(1);
  });

  it("reports the month checks and supporting-document gaps from aggregate data", async () => {
    accountingPeriod.findUnique.mockResolvedValue({
      id: "period-1", year: 2026, month: 9, status: "REVIEW", dueDate: null, submittedAt: null, closedAt: null,
      _count: { bankStatements: 1, cashTransactions: 1 },
    });
    financeDocument.findMany.mockResolvedValue([
      { accountingCategory: "EXPENSES_PURCHASES", bankTransaction: { statementLine: null } },
      { accountingCategory: "OTHER_DOCUMENTS", bankTransaction: null },
      { accountingCategory: null, bankTransaction: null },
    ]);
    expense.count.mockResolvedValueOnce(7).mockResolvedValueOnce(3).mockResolvedValueOnce(5);
    bankStatementLine.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
    financeDocument.count.mockResolvedValueOnce(4);

    const snapshot = await loadEpochAiContext("accounting", "period-1");

    expect(snapshot).toContain("stored file availability and delivery have not been verified");
    expect(JSON.parse(snapshot!.split("\n")[1])).toMatchObject({
      accountingPage: "/admin/accounting/2026/9",
      status: "REVIEW",
      monthlyReadiness: { ready: false, part1ItemCount: 3, part2DocumentCount: 1, uncategorizedCount: 1, issueCount: 1 },
      additionalExpenseSummaryRows: 7,
      additionalExpensesWithoutLinkedClassifiedFinanceDocument: 3,
      purchaseDocumentsAwaitingMatchInStoredFilingMonth: 4,
      recordedBankExpensesAwaitingStatementMatch: 5,
      unmatchedEurStatementLines: 2,
      matchedEurStatementLinesWithoutLinkedFinanceDocuments: 1,
      financeDocumentsAwaitingStatementMatch: 1,
    });
    expect(expense.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ currency: "EUR", approvalStatus: { notIn: ["REJECTED", "CANCELLED"] } }),
    });
  });
});
