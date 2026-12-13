import { describe, expect, it } from "vitest";
import {
  compareFinancialEvidence,
  type FinancialEvidence
} from "./financialDuplicate";

const original: FinancialEvidence = {
  originalFileName: "D999_Invoice.pdf",
  sha256: "a".repeat(64),
  proofCode: "D999",
  entityLabel: "TEST ONLY",
  supplierName: "Example Test Hotel Ltd.",
  invoiceNumber: "TEST-2026-001",
  invoiceDate: "2026-12-01",
  documentType: "FINAL_INVOICE",
  invoiceTotal: "1100.00",
  currency: "EUR"
};

const copy: FinancialEvidence = {
  ...original,
  originalFileName: "W099_Photo.jpg",
  sha256: "b".repeat(64),
  proofCode: "W099"
};

describe("Intelligent financial duplicate detection", () => {
  it("recognizes identical files with different names", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      sha256: original.sha256
    }).status).toBe("exact-file");
  });

  it("recognizes matching invoice information in different files", () => {
    expect(compareFinancialEvidence(original, copy).status)
      .toBe("possible-duplicate");
  });

  it("normalizes capitalization and decimal formatting", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      supplierName: "EXAMPLE TEST HOTEL LTD",
      invoiceTotal: "1100",
      currency: "eur"
    }).status).toBe("possible-duplicate");
  });

  it("flags different amounts", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      invoiceTotal: "1200.00"
    }).status).toBe("discrepancy");
  });

  it("flags different currencies", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      currency: "USD"
    }).status).toBe("discrepancy");
  });

  it("flags different invoice dates", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      invoiceDate: "2026-12-02"
    }).status).toBe("discrepancy");
  });

  it("does not treat deposit invoices as final invoice duplicates", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      documentType: "DEPOSIT_INVOICE"
    }).status).toBe("related");
  });

  it("does not treat credit notes as final invoice duplicates", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      documentType: "CREDIT_NOTE"
    }).status).toBe("related");
  });

  it("separates different suppliers", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      supplierName: "Another Hotel Ltd."
    }).status).toBe("no-match");
  });

  it("separates different invoice references", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      invoiceNumber: "TEST-2026-002"
    }).status).toBe("no-match");
  });

  it("requires review for punctuation-only reference matches", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      invoiceNumber: "TEST/2026/001"
    }).status).toBe("review");
  });

  it("preserves leading zeros in invoice references", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      invoiceNumber: "TEST-2026-01"
    }).status).toBe("no-match");
  });

  it("requires review for punctuation-only invoice references", () => {
    expect(compareFinancialEvidence(
      { ...original, invoiceNumber: "---" },
      { ...copy, invoiceNumber: "---" }
    ).status).toBe("review");
  });

  it("requires review for missing amounts", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      invoiceTotal: ""
    }).status).toBe("review");
  });

  it("requires review for invalid dates", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      invoiceDate: "2026-02-30"
    }).status).toBe("review");
  });

  it("requires review for missing supplier identity", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      supplierName: ""
    }).status).toBe("review");
  });

  it("requires review for missing entity labels", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      entityLabel: ""
    }).status).toBe("review");
  });

  it("separates different entity labels", () => {
    expect(compareFinancialEvidence(original, {
      ...copy,
      entityLabel: "OTHER TEST ENTITY"
    }).status).toBe("different-entity");
  });

  it("flags identical files across different entity labels", () => {
    const result = compareFinancialEvidence(original, {
      ...copy,
      sha256: original.sha256,
      entityLabel: "OTHER TEST ENTITY"
    });

    expect(result.status).toBe("exact-file");
    expect(result.reasons).toContain(
      "Different entity labels require review."
    );
  });

  it("never uses invalid hashes as evidence of identical files", () => {
    expect(compareFinancialEvidence(
      { ...original, sha256: "invalid" },
      { ...copy, sha256: "invalid" }
    ).status).toBe("possible-duplicate");
  });

  it("does not modify or automatically act on original evidence", () => {
    const before = JSON.stringify([original, copy]);

    const result = compareFinancialEvidence(original, copy);

    expect(result.automaticAction).toBe(false);
    expect(JSON.stringify([original, copy])).toBe(before);
  });
});