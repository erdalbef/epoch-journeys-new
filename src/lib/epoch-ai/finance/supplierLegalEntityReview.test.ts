import { describe, expect, it } from "vitest";
import { compareSupplierInformation } from "./compareSupplierInformation";
import { buildSupplierEnrichmentProposals } from "./buildSupplierEnrichmentProposals";
import { buildSupplierLegalEntityReview, isOperationalContactAmendmentField, operationalContactComparisons, operationalContactProposals, summarizeContactComparisons } from "./supplierLegalEntityReview";
import type { SupplierDocumentKind } from "./classifySupplierDocument";

const rows = compareSupplierInformation([
  { field: "legalName", value: "Fictional Invoice Company Lda", sourceLine: 28, attribution: "UNASSIGNED" },
  { field: "taxNumber", value: "PT 123 456 789", sourceLine: 28, attribution: "UNASSIGNED" },
  { field: "address", value: "Fictional invoice street", sourceLine: 29, attribution: "UNASSIGNED" },
  { field: "postalCode", value: "1234-567", sourceLine: 29, attribution: "UNASSIGNED" },
  { field: "email", value: "contact@example.invalid", sourceLine: 30, attribution: "SUPPLIER_LABEL" },
], { legalName: "Fictional Hotel Group", address: "Fictional hotel street" }).comparisons;

describe("Read-only legal entity evidence vs property contacts", () => {
  it("preserves all legal evidence and original source indices without claiming a property correction", () => {
    const review = buildSupplierLegalEntityReview(rows, { suggestedKind: "INVOICE", classificationStatus: "CANDIDATE" });
    expect(review.suggestedRole).toBe("INVOICING");
    expect(review.candidates.map(c => c.candidateIndex)).toEqual([0, 1, 2, 3]);
    expect(review.candidates[2]).toEqual({ field: "address", value: "Fictional invoice street", sourceLine: 29, candidateIndex: 2, attribution: "UNASSIGNED" });
    expect(review).toMatchObject({ roleVerified: false, paymentBeneficiaryVerified: false, addressOwnershipVerified: false, entityIdentityVerified: false, automaticAction: false, writeEnabled: false });
    expect(JSON.stringify(review)).not.toContain("Fictional hotel street");
  });
  it("keeps contact counts and evidence indices aligned", () => {
    const contact = operationalContactComparisons(rows);
    expect(contact.map(c => c.candidateIndex)).toEqual([4]);
    expect(summarizeContactComparisons(rows)).toEqual({ notRecorded: 1, textMatches: 0, possibleDiscrepancies: 0 });
    const result = operationalContactProposals(buildSupplierEnrichmentProposals(rows).proposals);
    expect(result.summary).toEqual({ missingValues: 1, possibleCorrections: 0, conflictingFields: 0 });
    expect(result.proposals.map(p => p.field)).toEqual(["email"]);
    expect(result.proposals[0].candidates[0].candidateIndex).toBe(4);
  });
  it.each(["CONTRACT", "QUOTATION", "PROFORMA_INVOICE", "CREDIT_NOTE", "PAYMENT_RECEIPT", "UNKNOWN"] as const)("uses only a tentative role for %s", kind => {
    const review = buildSupplierLegalEntityReview(rows, { suggestedKind: kind as SupplierDocumentKind, classificationStatus: "CANDIDATE" });
    const expected = kind === "CONTRACT" || kind === "QUOTATION" ? "CONTRACTING" : kind === "PROFORMA_INVOICE" || kind === "CREDIT_NOTE" ? "INVOICING" : null;
    expect(review.suggestedRole).toBe(expected);
    expect(review.paymentBeneficiaryVerified).toBe(false);
  });
  it("does not infer roles for ambiguous or absent classification", () => {
    expect(buildSupplierLegalEntityReview(rows, { suggestedKind: "INVOICE", classificationStatus: "AMBIGUOUS" }).suggestedRole).toBeNull();
    expect(buildSupplierLegalEntityReview(rows, null).suggestedRole).toBeNull();
  });
  it("allows only the three operational fields, including against unknown inputs", () => {
    expect(["website", "email", "phone"].every(isOperationalContactAmendmentField)).toBe(true);
    expect(["legalName", "taxNumber", "address", "postalCode", "bankAccount", "hotelGroupId", "unknown"].some(isOperationalContactAmendmentField)).toBe(false);
  });
});
