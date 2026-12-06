import { describe, expect, it } from "vitest";
import { comparePaymentEvidence } from "@/lib/accounting/savedDocumentMatching";
import { calculateTaxScenarios, movementEvidence, summarizeFinancePeriod, type ReviewedMovement } from "./periodFinanceReview";

function row(overrides: Partial<ReviewedMovement> = {}): ReviewedMovement {
  return {
    id: "row-1", statementId: "statement-1", date: "2026-06-08", valueDate: "2026-06-09",
    reference: "900000001", description: "Guiding services", amount: 2500, currency: "EUR", direction: "OUT",
    status: "no-document", movementKind: null, evidenceGap: null, recordHref: null,
    recordedMatchMismatch: false, matchCount: 0, documents: [], ...overrides,
  };
}

const baseTax = {
  taxableResult: "39936.40", supplierCostsAtRisk: "127915.80", cashAndAdvanceCostsAtRisk: "32446.05",
  rate: "10", prepayments: "0",
};

describe("year-to-date financial review", () => {
  it("counts repeated imports once, keeps recorded evidence and shows unsupported payment proof separately", () => {
    const debit = row();
    const duplicate = row({ id: "row-2", statementId: "another-import", status: "linked", matchCount: 1,
      documents: [{
        id: "bank-slip", title: "Card slip", original: "not-checked", type: "SUPPLIER_PAYMENT_PROOF",
        originalFileName: "card.pdf", fileSize: 100, provisional: false, invoiceDate: null, filingPeriod: null, reasons: [],
      }],
    });
    const transfer = row({ id: "row-3", reference: "other-ref", status: "linked", movementKind: "internal-transfer" });
    const incoming = row({ id: "row-4", reference: null, direction: "IN", amount: 4000 });
    const foreign = row({ id: "row-5", currency: "GBP" });
    const review = {
      rows: [debit, duplicate, transfer, incoming, foreign], statementCount: 2, limited: false,
      coverage: { gaps: [], limited: false },
    };
    const result = summarizeFinancePeriod([{ month: 6, review }], "EUR");

    expect(result.outflow).toBe(500000);
    expect(result.inflow).toBe(400000);
    expect(result.repeatCount).toBe(1);
    expect(result.months[0].foreignCurrencyCount).toBe(1);
    expect(result.groups.map(({ label }) => label)).toEqual(["Payment or other proof only", "Internal transfer"]);
    expect(result.exceptions.some(({ row: movement, label }) => movement.id === debit.id && label === "Repeated import")).toBe(true);
    expect(movementEvidence(duplicate)).toBe("Payment or other proof only");
    expect(movementEvidence({ ...duplicate, documents: [{
      ...duplicate.documents[0], type: "SUPPLIER_INVOICE", provisional: true,
    }] })).toBe("Pro forma or deposit evidence");
  });

  it("recognizes a transliterated supplier name without accepting amount alone", () => {
    const bank = { direction: "OUT" as const, currency: "EUR", amount: 2500, reference: "800000000", description: "PAYMENT GUNEY ORNEK" };
    const evidence = { direction: "OUT" as const, currency: "EUR", amounts: [2500], references: [], names: ["Güney Örnek"] };
    expect(comparePaymentEvidence(bank, evidence)).toHaveLength(2);
    expect(comparePaymentEvidence({ ...bank, description: "OTHER VENDOR" }, evidence)).toEqual([]);
  });
});

describe("tax planning arithmetic", () => {
  it("reproduces the worked figures and applies prepayments after calculating tax", () => {
    expect(calculateTaxScenarios(baseTax)?.map(({ grossTax }) => grossTax)).toEqual([399364, 723825, 2002983]);
    expect(calculateTaxScenarios({ ...baseTax, prepayments: "2000" })?.[1].balance).toBe(523825);
  });

  it("requires explicit inputs, respects losses and floors estimated balance at zero", () => {
    expect(calculateTaxScenarios({ ...baseTax, taxableResult: "" })).toBeNull();
    expect(calculateTaxScenarios({ ...baseTax, rate: "101" })).toBeNull();
    expect(calculateTaxScenarios({ ...baseTax, taxableResult: "-100.00" })?.[0].grossTax).toBe(0);
    expect(calculateTaxScenarios({ ...baseTax, prepayments: "5000" })?.[0].balance).toBe(0);
  });
});
