import { describe, expect, it } from "vitest";
import { existingOriginal, proofText, proposalFits, singleInvoice, suggestDate } from "./filingAdvice";
import { company, filingInput, filingPlan, filingScope } from "./importFiling";
import { reviewRows } from "./batchReview";
import { buildImportPreview } from "./importPreview";
import type { Checks } from "./prepareImport";

const d = {
  supplierName: "Fictional Software",
  invoiceNumber: "INV-88",
  documentType: "FINAL_INVOICE",
  invoiceTotal: "19.99",
  currency: "EUR",
  invoiceDate: "",
  dueDate: "2027-01-18",
};
const sample = { original: { ...d }, draft: { ...d }, duplicates: ["Existing payable"] };
const row = {
  id: "p",
  supplierNameMatches: true,
  cancelled: false,
  approvalStatus: "APPROVED",
  recordedPaymentStatus: "PAID",
  invoiceNumber: d.invoiceNumber,
  invoiceDate: "2026-12-18",
  approvedAmount: d.invoiceTotal,
  currency: "EUR",
  documentType: "FINAL_INVOICE",
};
const crm: NonNullable<Checks["crm"]> = {
  supplierName: d.supplierName,
  truncated: false,
  identityVerified: false,
  automaticAction: false,
  searchScope: "EXACT_COMMERCIAL_OR_LEGAL_NAME",
  candidates: [{ name: d.supplierName, status: "ACTIVE", registeredContractCount: 0 }],
};
const finance: NonNullable<Checks["finance"]> = {
  automaticAction: false,
  entityScopeVerified: false,
  searchedReference: d.invoiceNumber,
  payables: [row],
  expenses: [],
  sales: [],
  documents: [
    { id: "d", type: "SUPPLIER_PAYMENT_PROOF", supplierPayableId: "p", supplierPayablePaymentId: "t" },
  ],
  truncated: { expenses: false, sales: false, payables: false, documents: false },
};
const c = { crm, finance };
const input = filingInput.parse({
  kind: "invoice",
  company,
  file: "inv.pdf",
  sha256: "f".repeat(64),
  bytes: 500,
  invoiceNumber: d.invoiceNumber,
  documentType: "FINAL_INVOICE",
  supplier: d.supplierName,
  date: row.invoiceDate,
  dateFromPayableId: "p",
  due: d.dueDate,
  amount: d.invoiceTotal,
  currency: "EUR",
  purpose: "OFFICE_SOFTWARE",
  service: "Software",
  corrections: ["invoiceDate"],
});
const plan = filingPlan.parse({
  scope: filingScope,
  action: "original",
  payableId: "p",
  reference: "SP-1",
  supplier: d.supplierName,
  service: "Software",
  date: row.invoiceDate,
  amount: d.invoiceTotal,
  currency: "EUR",
  credit: "0.00",
  balance: "0.00",
  paid: "19.99",
  paymentStatus: "PAID",
  paymentCount: 1,
  coveredPayments: 1,
  payment: null,
  issued: 1,
  seal: "a".repeat(64),
});

describe("Single document review", () => {
  it("only offers a shortcut for one eligible standalone file and the supported company", async () => {
    const files = [new File(["%PDF-example"], "example.pdf")],
      items = reviewRows(await buildImportPreview(files), files);
    expect(singleInvoice(items, company)).toBe(items[0]);
    for (const set of [
      [],
      [...items, ...items],
      [{ ...items[0], archive: true }],
      [{ ...items[0], reason: "Held" }],
    ])
      expect(singleInvoice(set, company)).toBeNull();
    expect(singleInvoice(items, "Another")).toBeNull();
  });
  it("suggests only the payable date, preserving the extraction and due date", () => {
    expect(suggestDate(sample, c)).toEqual({ id: "p", date: "2026-12-18" });
    expect(sample.original.invoiceDate).toBe("");
    expect(sample.draft.invoiceDate).toBe("");
    expect(sample.draft.dueDate).toBe("2027-01-18");
  });
  it("never overwrites an extracted or manually entered date", () => {
    const entered = { ...d, invoiceDate: "2026-12-01" };
    expect(suggestDate({ ...sample, original: entered }, c)).toBeNull();
    expect(suggestDate({ ...sample, draft: entered }, c)).toBeNull();
  });
  it("the due date alone cannot fill a blank invoice date", () => {
    expect(suggestDate(sample, { crm, finance: { ...finance, payables: [] } })).toBeNull();
    expect(suggestDate(sample, undefined)).toBeNull();
  });
  it("holds ambiguous suppliers and truncated searches", () => {
    for (const cc of [
      { ...crm, truncated: true },
      { ...crm, candidates: [] },
      { ...crm, candidates: [...crm.candidates, ...crm.candidates] },
    ])
      expect(suggestDate(sample, { crm: cc, finance })).toBeNull();
    expect(
      suggestDate(sample, {
        crm,
        finance: { ...finance, truncated: { ...finance.truncated, documents: true } },
      }),
    ).toBeNull();
  });
  it("rejects conflicts in the supplier, status, date, amount, currency or invoice identity", () => {
    for (const override of [
      { supplierNameMatches: false },
      { approvalStatus: "DRAFT" },
      { recordedPaymentStatus: "CANCELLED" },
      { cancelled: true },
      { documentType: "PROFORMA" },
      { invoiceNumber: "INV-99" },
      { invoiceDate: "2026-02-31" },
      { approvedAmount: "19.98" },
      { currency: "USD" },
      { id: "../invalid" },
    ])
      expect(
        suggestDate(sample, { crm, finance: { ...finance, payables: [{ ...row, ...override }] } }),
      ).toBeNull();
  });
  it("blocks extra payables, expense and sales records", () => {
    for (const conflict of [{ payables: [row, row] }, { expenses: [{ id: "e" }] }, { sales: [{ id: "s" }] }])
      expect(suggestDate(sample, { crm, finance: { ...finance, ...conflict } })).toBeNull();
  });
  it("distinguishes an invoice from proof on the same payable", () => {
    expect(existingOriginal(d, c)).toBeNull();
    const prior = {
      crm,
      finance: { ...finance, documents: [{ id: "i", type: "SUPPLIER_INVOICE", supplierPayableId: "p" }] },
    };
    expect(existingOriginal(d, prior)).toBe("p");
    expect(suggestDate(sample, prior)).toBeNull();
  });
  it("does not infer a date from an unrelated or duplicate original", () => {
    for (const doc of [
      { supplierPayableId: "other" },
      { storedFingerprintTagMatches: true },
      { supplierPayablePaymentId: null },
    ])
      expect(
        suggestDate(sample, {
          crm,
          finance: { ...finance, documents: [{ ...finance.documents[0], ...doc }] },
        }),
      ).toBeNull();
  });
  it("requires an unchanged proposal and exact financial target", () => {
    expect(proposalFits(input, plan, c)).toBe(true);
    for (const mismatch of [
      { ...plan, amount: "20.00" },
      { ...plan, currency: "USD" },
      { ...plan, date: "2026-12-17" },
      { ...plan, payableId: "other" },
      { ...plan, coveredPayments: 2 },
      { ...plan, action: "draft" as const, payableId: null },
    ])
      expect(proposalFits(input, mismatch, c)).toBe(false);
  });
  it("reports partial evidence without implying settlement", () => {
    expect(proofText({ ...plan, paymentCount: 2 })).toBe("Proof linked to 1 of 2 payments");
    expect(proofText({ ...plan, coveredPayments: 0 })).toBe("No payment proof linked");
    expect(proofText({ ...plan, coveredPayments: 0, paymentCount: 0 })).toBe("No payment recorded");
  });
});
