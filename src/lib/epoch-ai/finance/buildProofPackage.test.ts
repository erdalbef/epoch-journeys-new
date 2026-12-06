import ExcelJS from "exceljs";
import JSZip from "jszip";
import { expect, it, vi } from "vitest";

import { buildProofPackage } from "./buildProofPackage";
import type { ReviewedMovement } from "./periodFinanceReview";

it("numbers only available originals from recorded links and uses the same number on repeat references", async () => {
  const document = {
    id: "invoice", title: "Supplier invoice", original: "not-checked" as const, type: "SUPPLIER_INVOICE" as const,
    originalFileName: "../supplier.pdf", fileSize: 3, provisional: false, invoiceDate: "2026-10-27",
    filingPeriod: { year: 2026, month: 10 }, reasons: [],
  };
  const row: ReviewedMovement = {
    id: "first", statementId: "statement", date: "2026-06-08", valueDate: "2026-06-09",
    reference: "bank-ref", description: "Guiding", amount: 2500, currency: "EUR", direction: "OUT",
    status: "linked", movementKind: null, evidenceGap: null, recordHref: null,
    recordedMatchMismatch: false, matchCount: 1, documents: [document],
  };
  const original = new Uint8Array([80, 68, 70]);
  const read = vi.fn(async (id: string) => {
    if (id === "unavailable") throw new Error("Unavailable");
    return original.buffer;
  });
  const pack = await buildProofPackage({ period: "2026-06", currency: "EUR", accountName: "Test account",
    rows: [
      row, { ...row, id: "second", reference: "split" },
      { ...row, id: "possible", reference: "different", status: "possible",
        documents: [{ ...document, id: "suggestion" }] },
      { ...row, id: "missing", reference: "last", documents: [{ ...document, id: "unavailable" }] },
    ],
  }, read);
  expect(read.mock.calls.map(([id]) => id)).toEqual(["invoice", "unavailable"]);
  expect(pack.unavailableCount).toBe(1);
  expect(pack.files.map(({ name }) => name)).toEqual(["finance-2026-06-movements.xlsx", "finance-2026-06-proofs-1.zip"]);
  const copy = new ExcelJS.Workbook();
  await copy.xlsx.load(await pack.files[0].blob.arrayBuffer());
  const sheet = copy.getWorksheet("Bank movements")!;
  expect(sheet.getCell("I2").text).toBe("Proof");
  expect(sheet.getCell("I3").text).toBe("P1");
  expect(sheet.getCell("I4").text).toBe("P1");
  expect(sheet.getCell("I5").value).toBeNull();
  expect(sheet.getCell("I6").value).toBeNull();
  expect(sheet.getCell("H6").text).toContain("original unavailable");
  const zip = await JSZip.loadAsync(await pack.files[1].blob.arrayBuffer());
  expect(await zip.file("Proofs/P1 - supplier.pdf")?.async("uint8array")).toEqual(original);
});
