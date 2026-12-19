import { describe, it, expect } from "vitest";
import { pageHint } from "./mixedBatch";
import {
  evidenceClues,
  invoiceAdvice,
  supplierSummary,
  bankSummary,
  type BatchRow,
} from "./importRecommendations";

function row(name = "invoice", ref = "INV-801", proof = false): BatchRow {
  const hint = pageHint(
    (proof ? "Payment receipt " : "") + "Invoice No " + ref,
  );
  return {
    item: {
      key: name,
      archive: true,
      reason: "",
      candidates: [],
      row: {
        path: name + ".pdf",
        source: "batch.zip",
        sha256: "1".repeat(64),
        kind: "PDF document",
        proofCode: "",
        bytes: 123,
        status: "ready",
      },
    },
    hint,
    repeat: false,
  };
}
function prepared() {
  const r = row();
  const d = {
    supplierName: "Example",
    purpose: "OFFICE_SOFTWARE",
    invoiceNumber: "INV-801",
    invoiceDate: "2026-12-18",
    dueDate: "",
    documentType: "FINAL_INVOICE",
    currency: "EUR",
    invoiceTotal: "19.99",
  };
  r.saved = { draft: { ...d }, original: { ...d }, duplicates: [] };
  r.checks = {
    crm: {
      supplierName: "Example",
      truncated: false,
      automaticAction: false,
      identityVerified: false,
      searchScope: "EXACT_COMMERCIAL_OR_LEGAL_NAME",
      candidates: [
        { name: "Example", status: "ACTIVE", registeredContractCount: 1 },
      ],
    },
    finance: {
      automaticAction: false,
      entityScopeVerified: false,
      searchedReference: d.invoiceNumber,
      expenses: [],
      documents: [],
      payables: [],
      sales: [],
      truncated: {
        expenses: false,
        payables: false,
        sales: false,
        documents: false,
      },
    },
    bank: {
      available: true,
      limited: false,
      automaticAction: false,
      entityScopeVerified: false,
      hints: [],
    },
  };
  r.decision = {
    state: "decision",
    next: "Check payment",
    reasons: ["Check payment"],
    details: [],
  };
  return r;
}
const proof = () => row("receipt", "INV-801", true);
describe("Local evidence suggestions", () => {
  it("pairs only the receipt and the corresponding unique invoice", () => {
    const m = evidenceClues([row(), proof(), row("second", "INV-802")]);
    expect(m.size).toBe(2);
    expect(m.get("invoice")?.peer).toBe("batch.zip / receipt.pdf");
    expect(m.get("receipt")?.peer).toBe("batch.zip / invoice.pdf");
  });
  it("keeps page text out of clues", () =>
    expect(
      JSON.stringify(pageHint("Invoice No INV-801 Secret company")),
    ).not.toContain("Secret"));
  it("does not pair short references even for prepared drafts", () => {
    const i = prepared();
    i.saved!.draft.invoiceNumber = "123";
    i.hint = pageHint("Invoice No 123");
    expect(i.hint.invoiceRef).toBeUndefined();
    expect(evidenceClues([i, row("receipt", "123", true)]).size).toBe(0);
  });
  it("a filed invoice cannot silently shift its proof to another invoice", () => {
    const i = prepared();
    i.filed = "p";
    expect(
      evidenceClues([i, row("other"), proof()]).get("receipt")?.peer,
    ).toBeUndefined();
  });
  it("does not use filename alone", () => {
    const i = row();
    i.hint = { kind: "invoice", source: "Filename only" };
    expect(evidenceClues([i, proof()]).size).toBe(0);
  });
  it("does not choose from multiple page numbers", () => {
    const i = row();
    i.hint = pageHint("Invoice No INV-801 Invoice No INV-802");
    expect(evidenceClues([i, proof()]).size).toBe(0);
  });
  it.each(["inv-801", "INV801", "INV/801"])(
    "does not silently normalize %s",
    (value) => {
      const m = evidenceClues([row("invoice", value), proof()]);
      expect(m.get("receipt")?.peer).toBeUndefined();
      expect(m.get("receipt")?.warning).toBeTruthy();
    },
  );
  it("never chooses between same references from different suppliers", () => {
    const i = row("second");
    expect(
      evidenceClues([i, row(), proof()]).get("receipt")?.warning,
    ).toBeTruthy();
  });
  it("rejects competing proofs", () => {
    expect(
      evidenceClues([proof(), row("receipt2", "INV-801", true), row()]).get(
        "invoice",
      )?.warning,
    ).toBeTruthy();
  });
  it("skips exact duplicates without losing original", () => {
    const dup = row("copy");
    dup.item.reason = "Exact duplicate";
    dup.item.row.status = "duplicate";
    expect(evidenceClues([dup, row(), proof()]).size).toBe(2);
  });
  it("suppresses the old suggestion after editing", () => {
    const i = prepared();
    i.saved!.draft.invoiceNumber = "INV-802";
    const m = evidenceClues([i, proof(), row("second", "INV-802", true)]);
    expect(m.get("invoice")?.warning).toMatch(/differs/);
    expect([...m.values()].some((v) => !!v.peer)).toBe(false);
  });
  it("does not pair held or filed documents", () => {
    const i = row();
    i.item.reason = "Unavailable";
    expect(evidenceClues([i, proof()]).size).toBe(0);
    const p = proof();
    p.filed = "p";
    expect(evidenceClues([row(), p]).size).toBe(0);
  });
  it("excludes non-invoices", () => {
    const i = row();
    i.hint.kind = "credit";
    expect(evidenceClues([i, proof()]).size).toBe(0);
  });
  it("recalculates after removing the proof", () => {
    const i = prepared();
    expect(evidenceClues([i, proof()]).size).toBe(2);
    expect(evidenceClues([i]).size).toBe(0);
  });
});
describe("Review advice", () => {
  it("directs tour services to Supplier Payables even when a contract exists", () => {
    const r = prepared();
    r.saved!.draft.purpose = "TOUR_SUPPLIER_SERVICE";
    const advice = invoiceAdvice(r);
    expect(advice?.attention).toBe(true);
    expect(advice?.action).toMatch(/contract in Supplier Payables/);
  });
  it.each(["", "UNKNOWN"])("requests a purpose check for %s", (value) => {
    const r = prepared();
    r.saved!.draft.purpose = value;
    expect(invoiceAdvice(r)?.attention).toBe(true);
    expect(invoiceAdvice(r)?.action).toContain("Expense purpose");
  });
  it("also flags a missing purpose field", () => {
    const r = prepared();
    delete r.saved!.draft.purpose;
    expect(invoiceAdvice(r)?.action).toContain("Expense purpose");
  });
  it("keeps overheads eligible for review", () => {
    const r = prepared();
    r.saved!.draft.purpose = "OTHER_OVERHEAD";
    expect(invoiceAdvice(r)?.attention).toBe(false);
  });
  it("checks for an existing payable before suggesting tour service review", () => {
    const r = prepared();
    r.saved!.draft.purpose = "TOUR_SUPPLIER_SERVICE";
    r.checks!.finance!.payables = [{ id: "prior" }];
    expect(invoiceAdvice(r)?.action).toContain("existing record");
  });
  it("suggests an unpaid draft without marking a shared receipt paid", () => {
    const r = prepared();
    const before = JSON.stringify(r);
    const plan = invoiceAdvice(r, evidenceClues([r, proof()]).get("invoice"));
    expect(plan?.action).toMatch(/unpaid/);
    expect(plan?.attention).toBe(false);
    expect(JSON.stringify(r)).toBe(before);
  });
  it("does not propose filing for unprepared, filed or blocked files", () => {
    const r = prepared();
    expect(invoiceAdvice(row())).toBeUndefined();
    r.filed = "p";
    expect(invoiceAdvice(r)).toBeUndefined();
    delete r.filed;
    r.item.reason = "Blocked";
    expect(invoiceAdvice(r)).toBeUndefined();
  });
  it("identifies an unavailable supplier", () => {
    const r = prepared();
    r.checks!.crm!.candidates = [];
    expect(supplierSummary(r.saved!, r.checks)).toMatch(/No exact/);
    expect(invoiceAdvice(r)?.attention).toBe(true);
  });
  it("does not verify identity from one candidate", () => {
    const r = prepared();
    expect(supplierSummary(r.saved!, r.checks)).toContain("Verify identity");
  });
  it("identifies a matching approved payable and attached original", () => {
    const r = prepared(),
      f = r.checks!.finance!;
    f.payables.push({
      id: "p",
      cancelled: false,
      invoiceNumber: "INV-801",
      approvedAmount: "19.99",
      invoiceDate: "2026-12-18",
      currency: "EUR",
      supplierNameMatches: true,
      documentType: "FINAL_INVOICE",
      approvalStatus: "APPROVED",
    });
    expect(invoiceAdvice(r)?.action).toContain("Existing payable");
    f.documents.push({
      id: "doc",
      supplierPayableId: "p",
      type: "SUPPLIER_INVOICE",
    });
    expect(invoiceAdvice(r)?.action).toMatch(/already attached/);
  });
  it("labels possible bank movements as unverified", () => {
    const r = prepared();
    r.checks!.bank!.hints.push({ key: "x", date: "2026-12-21", reasons: [] });
    expect(bankSummary(r.checks)).toContain("Payment unverified");
  });
  const cases: [string, (r: BatchRow) => void][] = [
    [
      "repeated invoice",
      (r) => {
        r.repeat = true;
      },
    ],
    [
      "dispute",
      (r) => {
        r.saved!.original.supplierName = "Novotel";
      },
    ],
    [
      "limited records",
      (r) => {
        r.checks!.finance!.truncated.documents = true;
      },
    ],
    [
      "existing expense",
      (r) => {
        r.checks!.finance!.expenses.push({ id: "e" });
      },
    ],
    [
      "draft mismatch",
      (r) => {
        r.saved!.draft.invoiceNumber = "INV-802";
      },
    ],
    [
      "invalid amount",
      (r) => {
        r.saved!.draft.invoiceTotal = "0";
      },
    ],
    [
      "invalid date",
      (r) => {
        r.saved!.draft.invoiceDate = "2026-02-30";
      },
    ],
    [
      "early due date",
      (r) => {
        r.saved!.draft.dueDate = "2026-12-01";
      },
    ],
    [
      "inactive supplier",
      (r) => {
        r.checks!.crm!.candidates[0].status = "INACTIVE";
      },
    ],
    [
      "limited supplier results",
      (r) => {
        r.checks!.crm!.truncated = true;
      },
    ],
    [
      "ambiguous CRM",
      (r) => {
        r.checks!.crm!.candidates.push(r.checks!.crm!.candidates[0]);
      },
    ],
    [
      "stale company",
      (r) => {
        r.checks!.crm!.supplierName = "Another";
      },
    ],
    [
      "missing checks",
      (r) => {
        delete r.checks;
      },
    ],
    [
      "existing duplicate",
      (r) => {
        r.saved!.duplicates.push("existing");
      },
    ],
    [
      "limited bank",
      (r) => {
        r.checks!.bank!.limited = true;
      },
    ],
    [
      "shared movement",
      (r) => {
        r.decision!.state = "held";
        r.decision!.next = "Shared bank movement";
      },
    ],
  ];
  it.each(cases)("flags %s instead of suggesting a new draft", (_, change) => {
    const r = prepared();
    change(r);
    expect(invoiceAdvice(r)?.attention).toBe(true);
  });
});
