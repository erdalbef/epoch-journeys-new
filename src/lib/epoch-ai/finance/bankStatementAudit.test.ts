import { describe, expect, it } from "vitest";
import { auditBankStatement } from "./bankStatementAudit";

const ledger = {
  id: "ledger", amount: 202, currency: "EUR", direction: "OUT",
  transactionDate: "2026-11-15", reference: "INV-9595", statementLine: null,
  status: "POSTED", type: "SUPPLIER_PAYMENT",
};
const line = {
  ...ledger, id: "line-1", matchStatus: "UNMATCHED",
  matchedBankTransactionId: null as string | null,
  matchedBankTransaction: null as typeof ledger | null,
};

describe("auditBankStatement", () => {
  it("identifies an amount difference using a shared bank reference", () => {
    const result = auditBankStatement([{ ...line, amount: 220 }], [ledger], null);
    expect(result.issues[0].finding).toContain("different amount");
    expect(result.unlinkedLedger).toEqual([ledger]);
  });

  it("identifies two statement lines competing for one transaction", () => {
    const result = auditBankStatement([line, { ...line, id: "line-2" }], [ledger], null);
    expect(result.issues).toHaveLength(2);
    expect(result.issues.every(({ finding }) => finding.includes("possible duplicate"))).toBe(true);
    expect(result.unlinkedLedger).toEqual([]);
  });

  it("checks saved matches and skips ledger entries outside the first statement", () => {
    const matched = {
      ...line, matchStatus: "MATCHED", matchedBankTransactionId: ledger.id,
      matchedBankTransaction: ledger,
    };
    const olderEntry = { ...ledger, id: "older", transactionDate: "2026-10-10" };
    expect(auditBankStatement([matched], [olderEntry], null)).toEqual({ issues: [], unlinkedLedger: [] });
    const result = auditBankStatement([{ ...matched, amount: 210 }], [], null);
    expect(result.issues[0].finding).toContain("Recorded match disagrees");
  });
});
