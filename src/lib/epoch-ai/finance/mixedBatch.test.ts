import { describe, it, expect, vi } from "vitest";
import JSZip from "jszip";
import { buildImportPreview } from "./importPreview";
import { reviewRows } from "./batchReview";
import {
  pageScanner,
  pageHint,
  canChoose,
  classify,
  pickInvoices,
  draftKind,
  type Hint,
} from "./mixedBatch";

const sample = (s: string) => new TextEncoder().encode("%PDF-" + s);
const file = (name: string, id = name) => new File([sample(id)], name);
async function inspect(...files: File[]) {
  return reviewRows(await buildImportPreview(files), files);
}
const invoice = pageHint("TAX INVOICE No. 789");
describe("mixed upload suggestions", () => {
  it.each([
    ["FATURA 600", "invoice"],
    ["Фактура № 808", "invoice"],
    ["Rechnung 32", "invoice"],
    ["Τιμολόγιο 220", "invoice"],
    ["Kredi kartı ekstresi · hesap özeti", "statement"],
    ["Bank statement Invoice 21", "statement"],
    ["Opening balance Invoice No 123 closing balance", "statement"],
    ["Credit Note for invoice 22", "credit"],
    ["Pro forma invoice", "advance"],
    ["Deposit invoice", "advance"],
    ["Payment confirmation Invoice 123", "proof"],
    ["Hotel contract Invoice Terms", "other"],
    ["scan no 200", "unknown"],
    ["invoiceable items", "unknown"],
    ["Remittance advice for Invoice No 801", "proof"],
    ["Payment for invoice no. 2211", "unknown"],
    ["Invoice summary", "unknown"],
  ] as const)("recognizes %s", (s, k) => expect(pageHint(s).kind).toBe(k));
  it("suggests one labeled reference on a receipt only", () => {
    expect(pageHint("Payment receipt Invoice No. A-225")).toEqual({
      kind: "proof",
      source: "PDF page 1",
      reference: "A-225",
    });
    expect(pageHint("Payment receipt 2026-12-04").reference).toBeUndefined();
    expect(
      pageHint("Payment receipt Invoice No A-225 Invoice No A-226").reference,
    ).toBeUndefined();
    expect(
      pageHint("Bank statement Invoice No A-225").reference,
    ).toBeUndefined();
  });
  it("holds a conflict between a filename and PDF text", async () => {
    const [row] = await inspect(file("receipt.pdf"));
    expect(classify(row, invoice).kind).toBe("unknown");
    expect(canChoose(row, classify(row, invoice))).toBe(false);
  });
  it("never bulk selects based on a filename alone", async () => {
    const [row] = await inspect(file("Invoice 120.jpg"));
    const h = classify(row);
    expect(h.kind).toBe("invoice");
    expect(h.pick).toBeFalsy();
    expect(pickInvoices([row], new Map([[row.key, h]]), () => true)).toEqual(
      [],
    );
  });
  it("does not turn a scan into proof without evidence", async () => {
    const [row] = await inspect(file("P31_IMG.jpg"));
    expect(classify(row).kind).toBe("unknown");
  });
  it("excludes duplicates including same-name copies", async () => {
    const [x, y] = await inspect(file("a.pdf"), file("a.pdf"));
    expect(classify(y, invoice).kind).toBe("duplicate");
    const h = new Map([[x.key, classify(x, invoice)]]);
    expect(pickInvoices([x, y], h, () => true)).toEqual([x.key]);
  });
  it("bounds batch size and skips unavailable drafts", async () => {
    const items = await inspect(
      ...Array.from({ length: 8 }, (_, i) => file(i + ".pdf")),
    );
    const h = new Map(items.map((i) => [i.key, classify(i, invoice)]));
    expect(pickInvoices(items, h, (k) => k !== items[0].key)).toEqual(
      items.slice(1, 6).map((i) => i.key),
    );
  });
  it("honors preview restrictions even after manual labeling", async () => {
    const rows = await inspect(
      file("invoice.csv"),
      file("bank.pdf"),
      new File([], "empty.zip"),
    );
    for (const row of rows)
      expect(
        canChoose(row, { kind: "invoice", source: "Your choice", pick: true }),
      ).toBe(false);
  });
  it("does not upgrade an extracted credit note to an invoice", () => {
    expect(
      draftKind({
        draft: { documentType: "CREDIT_NOTE" },
        original: {},
        duplicates: [],
      }),
    ).toBe("credit");
    expect(draftKind({ draft: {}, original: {}, duplicates: [] })).toBe(
      "unknown",
    );
  });
  it("does not extract text without opt-in by the importer", async () => {
    const f = file("scan.pdf"),
      before = await buildImportPreview([f]);
    const read = vi.fn(async () => "Invoice 54321"),
      scan = pageScanner(read);
    const after = await buildImportPreview(
      [f, file("second.pdf", "scan.pdf")],
      undefined,
      { onLocalPdf: scan.visit },
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect(after.rows[0]).toEqual(before.rows[0]);
    expect(after.rows[1].status).toBe("duplicate");
    expect(JSON.stringify(after)).not.toContain("54321");
  });
  it("retains no extracted page text and protects original bytes", async () => {
    const scan = pageScanner(async (bytes) => {
      bytes.fill(0);
      return "Invoice private name 478392";
    });
    const b = sample("a");
    await scan.visit("x", b);
    expect(b).toEqual(sample("a"));
    expect(scan.hints.get("x")).toEqual(invoice);
  });
  it("does not parse oversize or invalid PDF headers", async () => {
    const read = vi.fn(async () => "Invoice 502");
    const scan = pageScanner(read);
    await scan.visit("1", sample("a".repeat(4194304)));
    await scan.visit("2", new Uint8Array(100));
    expect(read).not.toHaveBeenCalled();
  });
  it("handles unreadable files and scans without enabling them", async () => {
    const scan = pageScanner(async () => {
      throw Error("encrypted");
    });
    await scan.visit("1", sample("data"));
    expect(scan.hints.get("1")?.kind).toBe("unknown");
    const empty = pageScanner(async () => " ");
    await empty.visit("b", sample("image"));
    expect(empty.hints.get("b")?.kind).toBe("unknown");
  });
  it("stops reading after the time budget", async () => {
    let now = 0;
    const scan = pageScanner(
      async () => {
        now += 12500;
        return "Invoice";
      },
      () => now,
    );
    await scan.visit("1", sample("one"));
    await scan.visit("2", sample("two"));
    expect(scan.hints.get("2")?.kind).toBe("unknown");
  });
  it("limits first-page scans to 40 unique PDFs", async () => {
    const read = vi.fn(async () => "invoice"),
      scan = pageScanner(read, () => 0);
    for (let i = 0; i < 45; i++) await scan.visit(String(i), sample("abc" + i));
    expect(read).toHaveBeenCalledTimes(40);
  });
  it("checks ZIP entries individually and preserves preview-only documents", async () => {
    const z = new JSZip();
    z.file("scans/first.pdf", "%PDF-Invoice");
    z.file("receipts/second.pdf", "%PDF-Payment receipt");
    z.file("bank.csv", "sample");
    const files = [
      new File(
        [
          await z.generateAsync({
            type: "arraybuffer",
            compression: "DEFLATE",
          }),
        ],
        "batch.zip",
      ),
    ];
    const scan = pageScanner(async (b) => new TextDecoder().decode(b));
    const batch = await buildImportPreview(files, undefined, {
      onLocalPdf: scan.visit,
    });
    expect(batch.errors).toEqual([]);
    const rows = reviewRows(batch, files).filter((r) => !r.reason);
    const hints = new Map<string, Hint>(
      rows.map((i) => [i.key, classify(i, scan.hints.get(i.row.sha256))]),
    );
    expect(pickInvoices(rows, hints, () => true)).toEqual([rows[0].key]);
    expect(hints.get(rows[1].key)?.kind).toBe("proof");
  });
});
