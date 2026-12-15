import { describe, expect, it } from "vitest";
import { validateSupplierAmendmentApproval } from "./validateSupplierAmendmentApproval";

const now = new Date("2026-12-15T10:00:00Z");
const updatedAt = new Date("2026-12-15T09:00:00Z");
const fingerprint = "a".repeat(64);

const proposal = {
  id: "fictional-proposal",
  supplierId: "fictional-hotel",
  fieldName: "legalName",
  status: "PENDING",
  currentValue: "Fictional Group",
  candidateValues: [{
    candidateIndex: 0,
    value: "Fictional Legal Company",
    sourceLine: 28,
    attribution: "UNASSIGNED",
  }],
  sourceType: "SUPPLIER_CONTRACT",
  sourceContractId: "fictional-contract",
  sourceFinanceDocumentId: null,
  sourceFingerprint: fingerprint,
  expectedSupplierUpdatedAt: updatedAt,
  expiresAt: new Date("2026-12-15T11:00:00Z"),
};

const evidence = {
  supplierId: "fictional-hotel",
  currentValue: "Fictional Group",
  supplierUpdatedAt: updatedAt,
  sourceSupplierId: "fictional-hotel",
  sourceType: "SUPPLIER_CONTRACT",
  sourceRecordId: "fictional-contract",
  sourceFingerprint: fingerprint,
};

const approval = {
  proposalId: "fictional-proposal",
  candidateIndex: 0,
  expectedValue: "Fictional Legal Company",
  approved: true,
  originalDocumentReviewed: true,
  independentEvidenceReviewed: true,
  verificationMethod: "OFFICIAL_REGISTRY",
  verificationReference: "Fictional registry record 123",
};

function check(
  request: unknown = approval,
  stored: unknown = proposal,
  current: unknown = evidence,
) {
  return validateSupplierAmendmentApproval(
    request, stored, current, now,
  );
}

describe("Supplier amendment approval validation", () => {
  it("prepares an explicitly reviewed amendment without writing", () => {
    expect(check()).toMatchObject({
      ok: true,
      fieldName: "legalName",
      previousValue: "Fictional Group",
      selectedValue: "Fictional Legal Company",
      sourceLine: 28,
      verificationStatus: "ADMIN_VERIFIED",
      independentVerificationPerformedBySystem: false,
      automaticAction: false,
      writeEnabled: false,
    });
  });

  it("requires explicit administrator approval", () => {
    expect(check({
      ...approval, approved: false,
    })).toMatchObject({
      ok: false, code: "INVALID_APPROVAL",
    });
  });

  it("requires review of original and independent evidence", () => {
    for (const field of [
      "originalDocumentReviewed",
      "independentEvidenceReviewed",
    ]) {
      expect(check({
        ...approval, [field]: false,
      })).toMatchObject({
        ok: false, code: "INVALID_APPROVAL",
      });
    }
  });

  it("rejects additional client-controlled fields", () => {
    expect(check({
      ...approval, actorId: "another-admin",
    })).toMatchObject({
      ok: false, code: "INVALID_APPROVAL",
    });
  });

  it("rejects already completed proposals", () => {
    for (const status of ["APPLIED", "REJECTED"]) {
      expect(check(approval, {
        ...proposal, status,
      })).toMatchObject({
        ok: false, code: "PROPOSAL_NOT_PENDING",
      });
    }
  });

  it("rejects expired or unlimited proposals", () => {
    for (const expiresAt of [now, null]) {
      expect(check(approval, {
        ...proposal, expiresAt,
      })).toMatchObject({
        ok: false, code: "PROPOSAL_EXPIRED",
      });
    }
  });

  it("rejects a changed supplier record or previous value", () => {
    for (const current of [
      { ...evidence, supplierUpdatedAt: now },
      { ...evidence, currentValue: "Different Company" },
    ]) {
      expect(check(approval, proposal, current))
        .toMatchObject({
          ok: false, code: "CRM_CHANGED",
        });
    }
  });

  it("rejects changed document bytes or document reference", () => {
    for (const current of [
      { ...evidence, sourceFingerprint: "b".repeat(64) },
      { ...evidence, sourceRecordId: "different-contract" },
    ]) {
      expect(check(approval, proposal, current))
        .toMatchObject({
          ok: false, code: "SOURCE_CHANGED",
        });
    }
  });

  it("rejects evidence belonging to another supplier", () => {
    expect(check(approval, proposal, {
      ...evidence,
      sourceSupplierId: "different-hotel",
    })).toMatchObject({
      ok: false, code: "SUPPLIER_MISMATCH",
    });
  });

  it("rejects candidates not present in the stored proposal", () => {
    expect(check({
      ...approval, candidateIndex: 4,
    })).toMatchObject({
      ok: false, code: "CANDIDATE_MISMATCH",
    });

    expect(check({
      ...approval, expectedValue: "Changed value",
    })).toMatchObject({
      ok: false, code: "CANDIDATE_MISMATCH",
    });
  });

  it("requires suitable legal identity verification", () => {
    expect(check({
      ...approval,
      verificationMethod: "OFFICIAL_WEBSITE",
    })).toMatchObject({
      ok: false, code: "VERIFICATION_METHOD_NOT_ALLOWED",
    });
  });

  it("rejects banking and hotel affiliation amendments", () => {
    for (const fieldName of ["iban", "hotelGroupId"]) {
      expect(check(approval, {
        ...proposal, fieldName,
      })).toMatchObject({
        ok: false, code: "INVALID_STORED_PROPOSAL",
      });
    }
  });

  it("rejects changes to already matching CRM information", () => {
    expect(check(
      approval,
      {
        ...proposal,
        currentValue: approval.expectedValue,
      },
      {
        ...evidence,
        currentValue: approval.expectedValue,
      },
    )).toMatchObject({
      ok: false, code: "NO_CHANGE_REQUIRED",
    });
  });

  it("rejects ambiguous duplicate candidate identifiers", () => {
    expect(check(approval, {
      ...proposal,
      candidateValues: [
        proposal.candidateValues[0],
        {
          ...proposal.candidateValues[0],
          value: "Different Company",
        },
      ],
    })).toMatchObject({
      ok: false, code: "INVALID_STORED_PROPOSAL",
    });
  });
});
