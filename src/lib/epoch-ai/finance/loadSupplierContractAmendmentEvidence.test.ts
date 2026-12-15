import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  contract: vi.fn(),
  supplier: vi.fn(),
  readFile: vi.fn(),
  readPdf: vi.fn(),
  readWord: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/db", () => ({
  db: {
    supplierContract: { findFirst: mocks.contract },
    supplier: { findUnique: mocks.supplier },
  },
}));

vi.mock("@/lib/storage/supplierContractFileStorage", () => ({
  readSupplierContractFile: mocks.readFile,
}));

vi.mock("@/lib/documents/pdfTextRows", () => ({
  readPdfTextRows: mocks.readPdf,
}));

vi.mock("@/lib/documents/readOfficeDocument", () => ({
  readWordDocument: mocks.readWord,
}));

import { loadSupplierContractAmendmentEvidence } from "./loadSupplierContractAmendmentEvidence";

const request = {
  supplierId: "fictional-hotel",
  contractId: "fictional-contract",
};

const bytes = Buffer.from("%PDF-1.7 fictional document");

const contract = {
  id: request.contractId,
  supplierId: request.supplierId,
  title: "Fictional Invoice",
  version: 1,
  updatedAt: new Date("2026-12-15T09:00:00Z"),
  originalFileName: "fictional.pdf",
  documentUrl: "https://private.example.invalid/fictional.pdf",
  fileSize: null,
};

const supplier = {
  id: request.supplierId,
  updatedAt: new Date("2026-12-15T09:30:00Z"),
  legalName: "Fictional Group",
  taxNumber: null,
  address: null,
  postalCode: null,
  website: null,
  email: null,
  phone: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.contract.mockResolvedValue(contract);
  mocks.supplier.mockResolvedValue(supplier);
  mocks.readFile.mockResolvedValue(bytes);

  mocks.readPdf.mockResolvedValue([[
    ["Supplier legal name: Fictional Hotel Lda"],
    ["Supplier VAT number: PT 123 456 789"],
  ]]);
});

describe("Server-side supplier amendment evidence", () => {
  it("regenerates proposals from original document bytes", async () => {
    const result =
      await loadSupplierContractAmendmentEvidence(request);

    expect(result).toMatchObject({
      ok: true,
      sourceRecordId: request.contractId,
      sourceSupplierId: request.supplierId,
      sourceFingerprint: createHash("sha256")
        .update(bytes).digest("hex"),
      supplierUpdatedAt: supplier.updatedAt,
      enrichment: {
        summary: {
          missingValues: 1,
          possibleCorrections: 1,
          conflictingFields: 0,
        },
      },
      supplierIdentityVerified: false,
      externalAiUsed: false,
      automaticAction: false,
      writeEnabled: false,
    });

    expect(mocks.contract).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: request.contractId,
          supplierId: request.supplierId,
        },
      }),
    );

    expect(mocks.readFile).toHaveBeenCalledWith(
      contract.documentUrl,
      request.supplierId,
    );

    expect(JSON.stringify(result))
      .not.toContain(contract.documentUrl);
  });

  it("rejects browser-supplied URLs or fingerprints", async () => {
    for (const extra of [
      { documentUrl: "https://example.invalid" },
      { sourceFingerprint: "a".repeat(64) },
    ]) {
      expect(
        await loadSupplierContractAmendmentEvidence({
          ...request, ...extra,
        }),
      ).toMatchObject({
        ok: false, code: "INVALID_EVIDENCE_REQUEST",
      });
    }

    expect(mocks.contract).not.toHaveBeenCalled();
  });

  it("rejects a missing original document", async () => {
    mocks.contract.mockResolvedValue(null);

    expect(
      await loadSupplierContractAmendmentEvidence(request),
    ).toMatchObject({
      ok: false, code: "SOURCE_NOT_FOUND",
    });

    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it("rejects another supplier's document", async () => {
    mocks.contract.mockResolvedValue({
      ...contract, supplierId: "different-hotel",
    });

    expect(
      await loadSupplierContractAmendmentEvidence(request),
    ).toMatchObject({
      ok: false, code: "SOURCE_NOT_FOUND",
    });

    expect(mocks.readFile).not.toHaveBeenCalled();
  });

  it("rejects unsupported document formats", async () => {
    mocks.contract.mockResolvedValue({
      ...contract, originalFileName: "fictional.exe",
    });

    expect(
      await loadSupplierContractAmendmentEvidence(request),
    ).toMatchObject({
      ok: false, code: "UNSUPPORTED_FORMAT",
    });
  });

  it("enforces metadata and actual document size limits", async () => {
    mocks.contract.mockResolvedValue({
      ...contract, fileSize: 5 * 1024 * 1024,
    });

    expect(
      await loadSupplierContractAmendmentEvidence(request),
    ).toMatchObject({
      ok: false, code: "SIZE_LIMIT",
    });

    expect(mocks.readFile).not.toHaveBeenCalled();

    mocks.contract.mockResolvedValue(contract);
    mocks.readFile.mockResolvedValue(
      Buffer.alloc(5 * 1024 * 1024),
    );

    expect(
      await loadSupplierContractAmendmentEvidence(request),
    ).toMatchObject({
      ok: false, code: "SIZE_LIMIT",
    });
  });

  it("rejects a changed recorded document size", async () => {
    mocks.contract.mockResolvedValue({
      ...contract, fileSize: bytes.length + 1,
    });

    expect(
      await loadSupplierContractAmendmentEvidence(request),
    ).toMatchObject({
      ok: false, code: "SOURCE_SIZE_CHANGED",
    });
  });

  it("rejects a false PDF file extension", async () => {
    mocks.readFile.mockResolvedValue(
      Buffer.from("Not a PDF"),
    );

    expect(
      await loadSupplierContractAmendmentEvidence(request),
    ).toMatchObject({
      ok: false, code: "INVALID_DOCUMENT_FORMAT",
    });
  });

  it("supports locally extracted Word document evidence", async () => {
    mocks.contract.mockResolvedValue({
      ...contract, originalFileName: "fictional.docx",
    });

    mocks.readFile.mockResolvedValue(
      Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x01]),
    );

    mocks.readWord.mockResolvedValue([{
      blocks: [{
        text: "Supplier legal name: Fictional Hotel Lda",
      }],
    }]);

    expect(
      await loadSupplierContractAmendmentEvidence(request),
    ).toMatchObject({
      ok: true,
      enrichment: {
        summary: {
          possibleCorrections: 1,
        },
      },
      writeEnabled: false,
    });
  });

  it("rejects unreadable text", async () => {
    mocks.readPdf.mockResolvedValue([]);

    expect(
      await loadSupplierContractAmendmentEvidence(request),
    ).toMatchObject({
      ok: false, code: "UNREADABLE_DOCUMENT",
    });
  });

  it("rejects a missing CRM supplier", async () => {
    mocks.supplier.mockResolvedValue(null);

    expect(
      await loadSupplierContractAmendmentEvidence(request),
    ).toMatchObject({
      ok: false, code: "SUPPLIER_NOT_FOUND",
    });
  });

  it("produces a different fingerprint when bytes change", async () => {
    const first =
      await loadSupplierContractAmendmentEvidence(request);

    mocks.readFile.mockResolvedValue(
      Buffer.from("%PDF-1.7 changed document"),
    );

    const second =
      await loadSupplierContractAmendmentEvidence(request);

    if (!first.ok || !second.ok) {
      throw new Error("Evidence loading failed");
    }

    expect(first.sourceFingerprint)
      .not.toBe(second.sourceFingerprint);
  });

  it("does not expose private storage errors", async () => {
    mocks.readFile.mockRejectedValue(
      new Error("Fictional private storage error"),
    );

    expect(
      await loadSupplierContractAmendmentEvidence(request),
    ).toEqual({
      ok: false,
      code: "EVIDENCE_READ_FAILED",
      automaticAction: false,
      writeEnabled: false,
    });
  });

  it("rejects source metadata changed during extraction", async () => {
    for (const latest of [
      null,
      { ...contract, supplierId: "different-hotel" },
      { ...contract, version: 2 },
      { ...contract, documentUrl: "https://example.invalid/new" },
      { ...contract, updatedAt: new Date("2026-12-15T10:00:00Z") },
      { ...contract, originalFileName: "replacement.pdf" },
      { ...contract, fileSize: bytes.length },
      { ...contract, title: "Replacement" },
    ]) {
      mocks.contract.mockResolvedValueOnce(contract)
        .mockResolvedValueOnce(latest);

      expect(
        await loadSupplierContractAmendmentEvidence(request),
      ).toMatchObject({
        ok: false, code: "SOURCE_CHANGED",
        writeEnabled: false,
      });
    }
  });

  it("reports limited extraction rather than claiming complete evidence", async () => {
    mocks.readPdf.mockResolvedValue([[
      ...Array.from({ length: 251 }, () => ["Fictional text"]),
    ]]);

    expect(
      await loadSupplierContractAmendmentEvidence(request),
    ).toMatchObject({
      ok: true,
      extractionLimited: true,
      writeEnabled: false,
    });
  });
});
