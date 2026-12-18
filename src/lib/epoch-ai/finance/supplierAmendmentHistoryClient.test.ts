import { describe, expect, it } from "vitest";
import { parseSupplierAmendmentHistory, parseSupplierAmendmentApplied } from "./supplierAmendmentHistoryClient";
const locked = { supplierId: "supplier", writeEnabled: false, historyAvailable: false, events: [], nextCursor: null };
describe("Amendment response validation", () => {
  it("accepts a verified locked status", () => {
    expect(parseSupplierAmendmentHistory(locked, "supplier")).toEqual(locked);
  });
  it("rejects contradictory or wrong-supplier responses", () => {
    expect(parseSupplierAmendmentHistory({ ...locked, writeEnabled: true }, "supplier")).toBeNull();
    expect(parseSupplierAmendmentHistory(locked, "other-supplier")).toBeNull();
    expect(parseSupplierAmendmentHistory({ ...locked, nextCursor: "foreign" }, "supplier")).toBeNull();
  });
  it("requires a complete applied confirmation", () => {
    const ok = { ok: true, supplierId: "supplier", fieldName: "email",
      proposalId: "proposal", eventId: "event", updatedAt: "2026-12-16T12:00:00.000Z",
      automaticAction: false, independentVerificationPerformedBySystem: false };
    expect(parseSupplierAmendmentApplied(ok, "supplier", "email")).toEqual(ok);
    expect(parseSupplierAmendmentApplied(ok, "supplier", "phone")).toBeNull();
    expect(parseSupplierAmendmentApplied({ ...ok, eventId: null }, "supplier", "email")).toBeNull();
  });
});
