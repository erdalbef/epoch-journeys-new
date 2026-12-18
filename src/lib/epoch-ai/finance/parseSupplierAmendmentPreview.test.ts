import { describe, expect, it } from "vitest";
import { parseSupplierAmendmentPreview, selectableCandidate } from "./parseSupplierAmendmentPreview";
const c = { candidateIndex: 0, value: "Fictional Ltd", sourceLine: 28, attribution: "UNASSIGNED" };
const p = { fieldName: "legalName", currentValue: "Fictional Group", reason: "POSSIBLE_CORRECTION", verificationPolicy: "LEGAL_IDENTITY", candidateValues: [c], selectedCandidateIndex: null, ownershipVerified: false, administratorReviewRequired: true };
const stamp = "2026-12-15T10:00:00.000Z";
const base = { supplierId: "fictional-hotel", expectedSupplierUpdatedAt: stamp, source: { type: "SUPPLIER_CONTRACT", contractId: "fictional-contract", reference: "fictional.pdf", version: 1, updatedAt: stamp, fingerprint: "a".repeat(64) }, proposals: [p], summary: { missingValues: 0, possibleCorrections: 1, conflictingFields: 0 }, originalDocumentReviewRequired: true, independentEvidenceReviewRequired: true, administratorReviewRequired: true, supplierIdentityVerified: false, proposalPersisted: false, externalAiUsed: false, automaticAction: false, writeEnabled: false };
const parse = (v: unknown = base) => parseSupplierAmendmentPreview(v, "fictional-hotel", "fictional-contract");
describe("Read-only supplier amendment preview response", () => {
  it("accepts matching read-only evidence", () => { expect(parse()?.proposals[0].fieldName).toBe("legalName"); });
  it("rejects mismatched supplier and contract", () => { expect(parse({...base, supplierId:"other"})).toBeNull(); expect(parse({...base, source:{...base.source, contractId:"other"}})).toBeNull(); });
  it("rejects write-enabled or saved response flags", () => { for (const key of ["writeEnabled", "proposalPersisted", "automaticAction", "supplierIdentityVerified", "externalAiUsed"]) expect(parse({...base, [key]:true})).toBeNull(); });
  it("rejects unknown fields and duplicate candidates", () => { expect(parse({...base, proposals:[{...p, fieldName:"iban"}]})).toBeNull(); expect(parse({...base, proposals:[{...p, candidateValues:[c,c]}]})).toBeNull(); });
  it("rejects preselected candidates or verified ownership", () => { expect(parse({...base, proposals:[{...p, selectedCandidateIndex:0}]})).toBeNull(); expect(parse({...base, proposals:[{...p, ownershipVerified:true}]})).toBeNull(); });
  it("rejects inconsistent summaries and policies", () => { expect(parse({...base, summary:{...base.summary, possibleCorrections:2}})).toBeNull(); expect(parse({...base, proposals:[{...p, verificationPolicy:"OFFICIAL_WEBSITE"}]})).toBeNull(); });
  it("blocks conflicting candidate selections", () => { const result=parse({...base, proposals:[{...p, reason:"MULTIPLE_CANDIDATES", candidateValues:[c,{...c, candidateIndex:1,value:"Other Ltd"}]}], summary:{missingValues:0,possibleCorrections:0,conflictingFields:1}}); expect(result).not.toBeNull(); const proposal=result!.proposals[0]; expect(selectableCandidate(proposal,proposal.candidateValues[0])).toBe(false); });
  it("rejects proposals that already match the CRM", () => { expect(parse({...base, proposals:[{...p,currentValue:"fictional ltd"}]})).toBeNull(); });
  it("rejects invalid fingerprints and storage URLs", () => { expect(parse({...base, source:{...base.source,fingerprint:"bad"}})).toBeNull(); expect(parse({...base,source:{...base.source,documentUrl:"https://example.invalid"}})).toBeNull(); });
});
