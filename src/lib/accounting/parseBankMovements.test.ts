import { describe, expect, it } from "vitest";
import { utils, write } from "xlsx";
import { parseBankMovements } from "./parseBankMovements";

const endOfNovember = new Date("2026-11-30T23:59:59Z");

describe("bank movements import", () => {
  it.each(["xls", "xlsx"] as const)("imports an original .%s export with headings, dates and debit/credit", (bookType) => {
    const workbook = utils.book_new();
    utils.book_append_sheet(workbook, utils.aoa_to_sheet([
      ["Bank movements"],
      ["Transaction Date", "Value Date", "Debit", "Credit", "Description", "Reference", "Balance"],
      [new Date("2026-11-04T00:00:00Z"), "05.11.2026", 19.99, "", "Adobe", "REF-1", 1000],
      ["06/11/2026", "", "", "1.234,50", "Customer receipt", "REF-2", ""],
      ["Total", "", 19.99, 1234.50],
    ]), "Movements");

    const rows = parseBankMovements(write(workbook, { type: "buffer", bookType }), `.${bookType}`, "EUR", endOfNovember);
    expect(rows.map(({ transactionDate, direction, amount, reference }) => ({
      date: transactionDate.toISOString().slice(0, 10), direction, amount: amount.toFixed(2), reference,
    }))).toEqual([
      { date: "2026-11-04", direction: "OUT", amount: "19.99", reference: "REF-1" },
      { date: "2026-11-06", direction: "IN", amount: "1234.50", reference: "REF-2" },
    ]);
    expect(rows[0].valueDate?.toISOString().slice(0, 10)).toBe("2026-11-05");
    expect(rows[0].matchStatus).toBe("UNMATCHED");
  });

  it("preserves the existing signed-amount CSV import", () => {
    const rows = parseBankMovements(Buffer.from('Date,Amount,Description\n2026-11-04,-19.99,"Adobe, Acrobat"'),
      ".csv", "EUR", endOfNovember);
    expect(rows[0]).toMatchObject({ direction: "OUT", description: "Adobe, Acrobat" });
  });
});
