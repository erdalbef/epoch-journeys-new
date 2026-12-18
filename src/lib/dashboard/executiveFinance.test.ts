import { describe, expect, it } from "vitest";
import { formatNativeMoney, summarizeBank, summarizeMetric } from "./executiveFinance";
import type { MetricRow } from "./executiveFinance";

describe("executive financial presentation", () => {
  it("does not combine EUR and GBP or fold receipts into bookings", () => {
    const rows: MetricRow[] = [
      { metric: "received", currency: "EUR", records: "2", amount: "1200.00" },
      { metric: "received", currency: "GBP", records: "1", amount: "125.50" },
      { metric: "unlinked", currency: "EUR", records: "2", amount: "1200.00" },
    ];
    expect(summarizeMetric(rows, "received")).toEqual({
      values: [{ currency: "EUR", cents: 120000 }, { currency: "GBP", cents: 12550 }],
      count: 3, excluded: 0,
    });
    expect(summarizeMetric(rows, "confirmedBookingValue")).toEqual({ values: [], count: 0, excluded: 0 });
  });
  it("excludes invalid or non-finite values without silently replacing them with zero", () => {
    expect(summarizeMetric([
      { metric: "received", currency: "INVALID", records: "2", amount: "50.00" },
      { metric: "received", currency: "EUR", records: "1", amount: "NaN" },
    ], "received")).toEqual({ values: [], count: 3, excluded: 3 });
  });
  it("calculates a difference between posted movements and stored balance", () => {
    const result = summarizeBank([{
      currency: "EUR", opening: "0.00", stored: "140.10",
      incoming: "250.00", outgoing: "90.89", mismatch_count: "0",
    }]);
    expect(result.calculated).toEqual([{ currency: "EUR", cents: 15911 }]);
    expect(result.differences).toEqual([{ currency: "EUR", cents: 1901 }]);
    expect(result.accountsWithDifference).toBe(1);
    expect(formatNativeMoney(result.differences[0])).toBe("€19.01");
  });
  it("does not let opposing differences cancel or compare mismatched currencies", () => {
    const result = summarizeBank([
      { currency: "EUR", opening: "0.00", stored: "90.00", incoming: "100.00", outgoing: "0.00", mismatch_count: "0" },
      { currency: "EUR", opening: "0.00", stored: "110.00", incoming: "100.00", outgoing: "0.00", mismatch_count: "0" },
      { currency: "GBP", opening: "0.00", stored: "40.00", incoming: "50.00", outgoing: "0.00", mismatch_count: "1" },
    ]);
    expect(result.differences).toEqual([{ currency: "EUR", cents: 2000 }]);
    expect(result.compared).toBe(2);
    expect(result.accountsWithDifference).toBe(2);
    expect(result.notCompared).toBe(1);
  });
  it("distinguishes an empty bank-account set from a recorded zero balance", () => {
    expect(summarizeBank([]).stored).toEqual({ values: [], count: 0, excluded: 0 });
    const result = summarizeBank([{ currency: "EUR", opening: "0.00", stored: "0.00", incoming: "0.00", outgoing: "0.00", mismatch_count: "0" }]);
    expect(result.stored.values).toEqual([{ currency: "EUR", cents: 0 }]);
    expect(result.accountsWithDifference).toBe(0);
  });
});
