import { describe, expect, it } from "vitest";
import {
  proposeDocumentName,
  readableName
} from "./documentNaming";

const sample = {
  originalFileName: "D999_Sample_Invoice.PDF",
  proofCode: "D999",
  supplierName: "EXAMPLE TEST HOTEL LTD",
  invoiceNumber: "TEST-2026-001",
  invoiceDate: "2026-12-01",
  documentType: "FINAL_INVOICE",
  invoiceTotal: "1100",
  currency: "eur"
};

describe("Standard financial document naming", () => {
  it("generates the approved filename structure", () => {
    expect(proposeDocumentName(sample).filename).toBe(
      "D999_2026-12-01_Example-Test-Hotel-Ltd_Invoice_TEST-2026-001_EUR-1100.00.pdf"
    );
  });

  it("preserves mixed case and known abbreviations", () => {
    expect(readableName("Keytel GmbH")).toBe("Keytel GmbH");
    expect(readableName("EPOCH JOURNEYS OOD")).toBe(
      "Epoch Journeys OOD"
    );
    expect(readableName("DHL EXPRESS")).toBe("DHL Express");
  });

  it("preserves accented characters", () => {
    expect(readableName("HÔTEL ÉTOILE")).toBe("Hôtel Étoile");
  });

  it("updates the name after an amount correction", () => {
    expect(proposeDocumentName({
      ...sample,
      invoiceTotal: "1200.5"
    }).filename).toContain("EUR-1200.50.pdf");
  });

  it("preserves the actual image extension", () => {
    expect(proposeDocumentName({
      ...sample,
      originalFileName: "photo.JPG"
    }).filename).toMatch(/\.jpg$/);
  });

  it("does not invent missing references", () => {
    expect(proposeDocumentName({
      ...sample,
      invoiceNumber: ""
    }).filename).toBeNull();
  });

  it("rejects invalid calendar dates", () => {
    expect(proposeDocumentName({
      ...sample,
      invoiceDate: "2026-02-30"
    }).filename).toBeNull();
  });

  it("rejects unsafe or unknown document types", () => {
    expect(proposeDocumentName({
      ...sample,
      documentType: "constructor"
    }).filename).toBeNull();
  });

  it("distinguishes deposit invoices from final invoices", () => {
    expect(proposeDocumentName({
      ...sample,
      documentType: "DEPOSIT_INVOICE"
    }).filename).toContain("_Deposit-Invoice_");
  });

  it("removes unsafe filename characters", () => {
    const filename = proposeDocumentName({
      ...sample,
      supplierName: "Example / Hotel: Ltd",
      invoiceNumber: "INV/001"
    }).filename;

    expect(filename).not.toBeNull();
    expect(filename).not.toMatch(/[<>:"/\\|?*]/);
  });

  it("does not require an invented proof code", () => {
    expect(proposeDocumentName({
      ...sample,
      proofCode: ""
    }).filename).toMatch(/^2026-12-01_/);
  });

  it("rejects invalid proof codes", () => {
    expect(proposeDocumentName({
      ...sample,
      proofCode: "UNKNOWN"
    }).filename).toBeNull();
  });

  it("rejects excessively long filenames", () => {
    expect(proposeDocumentName({
      ...sample,
      supplierName: "A".repeat(300)
    }).filename).toBeNull();
  });

  it("preserves original source metadata", () => {
    const before = JSON.stringify(sample);
    proposeDocumentName(sample);
    expect(JSON.stringify(sample)).toBe(before);
  });
});