import { describe, expect, it } from "vitest";
import { supplierAmendmentWritesEnabled } from "./supplierAmendmentReleaseGate";

describe("Stage 1B supplier amendment release lock", () => {
  it("keeps live writes disabled", () => {
    expect(supplierAmendmentWritesEnabled()).toBe(false);
  });
});
