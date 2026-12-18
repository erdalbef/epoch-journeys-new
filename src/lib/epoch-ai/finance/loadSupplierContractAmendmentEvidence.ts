import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";

import { db } from "@/lib/db";
import { readSupplierContractFile } from "@/lib/storage/supplierContractFileStorage";
import { readPdfTextRows } from "@/lib/documents/pdfTextRows";
import { readWordDocument } from "@/lib/documents/readOfficeDocument";
import { extractSupplierInformation } from "./extractSupplierInformation";
import { compareSupplierInformation } from "./compareSupplierInformation";
import { buildSupplierEnrichmentProposals } from "./buildSupplierEnrichmentProposals";
import { classifySupplierDocument } from "./classifySupplierDocument";
import { buildSupplierLegalEntityReview } from "./supplierLegalEntityReview";

const MAX_ANALYSIS_BYTES = 4 * 1024 * 1024;
const recordId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);

const inputSchema = z.object({
  supplierId: recordId,
  contractId: recordId,
}).strict();

function failure(code: string) {
  return {
    ok: false as const,
    code,
    automaticAction: false as const,
    writeEnabled: false as const,
  };
}

// Internal server service only.
// The calling API must authenticate and authorize the administrator.
// No document URL, candidate value or fingerprint is accepted
// from the browser as trusted evidence.
export async function loadSupplierContractAmendmentEvidence(
  request: unknown,
) {
  const parsed = inputSchema.safeParse(request);

  if (!parsed.success) {
    return failure("INVALID_EVIDENCE_REQUEST");
  }

  const { supplierId, contractId } = parsed.data;

  try {
    const contract = await db.supplierContract.findFirst({
      where: {
        id: contractId,
        supplierId,
      },
      select: {
        id: true,
        supplierId: true,
        title: true,
        version: true,
        updatedAt: true,
        originalFileName: true,
        documentUrl: true,
        fileSize: true,
      },
    });

    if (
      !contract?.documentUrl ||
      contract.id !== contractId ||
      contract.supplierId !== supplierId
    ) {
      return failure("SOURCE_NOT_FOUND");
    }

    const extension = contract.originalFileName
      ?.split(".").pop()?.toLowerCase();

    if (extension !== "pdf" && extension !== "docx") {
      return failure("UNSUPPORTED_FORMAT");
    }

    if (
      contract.fileSize !== null &&
      (
        contract.fileSize < 1 ||
        contract.fileSize > MAX_ANALYSIS_BYTES
      )
    ) {
      return failure("SIZE_LIMIT");
    }

    const bytes = await readSupplierContractFile(
      contract.documentUrl,
      supplierId,
    );

    if (!bytes.length) {
      return failure("UNREADABLE_DOCUMENT");
    }

    if (bytes.length > MAX_ANALYSIS_BYTES) {
      return failure("SIZE_LIMIT");
    }

    if (
      contract.fileSize !== null &&
      contract.fileSize !== bytes.length
    ) {
      return failure("SOURCE_SIZE_CHANGED");
    }

    if (
      extension === "pdf" &&
      bytes.subarray(0, 5).toString("ascii") !== "%PDF-"
    ) {
      return failure("INVALID_DOCUMENT_FORMAT");
    }

    if (
      extension === "docx" &&
      bytes.subarray(0, 4).toString("hex") !== "504b0304"
    ) {
      return failure("INVALID_DOCUMENT_FORMAT");
    }

    // Hash the actual original document bytes, not the filename
    // or the extracted text.
    const sourceFingerprint = createHash("sha256")
      .update(bytes)
      .digest("hex");

    let text: string;

    try {
      if (extension === "pdf") {
        const pages = await readPdfTextRows(bytes, {
          maxPages: 15,
        });

        text = pages
          .flatMap((page) => page.map((row) => row.join(" ")))
          .join("\n");
      } else {
        const sections = await readWordDocument(bytes);

        text = sections.flatMap(({ blocks }) =>
          blocks.flatMap((block) =>
            "text" in block
              ? [block.text]
              : block.rows.map((row) => row.join(" ")),
          ),
        ).join("\n");
      }
    } catch {
      return failure("UNREADABLE_DOCUMENT");
    }

    if (!text.trim()) {
      return failure("UNREADABLE_DOCUMENT");
    }

    const supplier = await db.supplier.findUnique({
      where: { id: supplierId },
      select: {
        id: true,
        updatedAt: true,
        legalName: true,
        taxNumber: true,
        address: true,
        postalCode: true,
        website: true,
        email: true,
        phone: true,
      },
    });

    if (!supplier || supplier.id !== supplierId) {
      return failure("SUPPLIER_NOT_FOUND");
    }

    const currentProfile = {
      legalName: supplier.legalName,
      taxNumber: supplier.taxNumber,
      address: supplier.address,
      postalCode: supplier.postalCode,
      website: supplier.website,
      email: supplier.email,
      phone: supplier.phone,
    };

    // Recheck document metadata after local extraction.
    // This is a read-only snapshot, not transaction-time authorization.
    const latest = await db.supplierContract.findFirst({
      where: {
        id: contractId,
        supplierId,
      },
      select: {
        id: true,
        supplierId: true,
        title: true,
        version: true,
        updatedAt: true,
        originalFileName: true,
        documentUrl: true,
        fileSize: true,
      },
    });

    if (
      !latest ||
      latest.id !== contract.id ||
      latest.supplierId !== supplierId ||
      latest.version !== contract.version ||
      latest.updatedAt.getTime() !== contract.updatedAt.getTime() ||
      latest.documentUrl !== contract.documentUrl ||
      latest.fileSize !== contract.fileSize ||
      latest.originalFileName !== contract.originalFileName ||
      latest.title !== contract.title
    ) {
      return failure("SOURCE_CHANGED");
    }

    const extracted = extractSupplierInformation(text);

    const comparison = compareSupplierInformation(
      extracted.candidates,
      currentProfile,
    );

    const enrichment = buildSupplierEnrichmentProposals(
      comparison.comparisons,
    );

    const classification = classifySupplierDocument(text, "CONTRACT");
    const legalEntityReview = buildSupplierLegalEntityReview(comparison.comparisons,
      classification.classificationStatus === "CANDIDATE"
        ? { suggestedKind: classification.suggestedKind, classificationStatus: "CANDIDATE" } : null);

    return {
      ok: true as const,
      supplierId,
      supplierUpdatedAt: supplier.updatedAt,
      currentProfile,

      sourceType: "SUPPLIER_CONTRACT" as const,
      sourceRecordId: contract.id,
      sourceSupplierId: contract.supplierId,
      sourceReference:
        contract.originalFileName || contract.title,
      sourceVersion: contract.version,
      sourceUpdatedAt: contract.updatedAt,
      sourceFingerprint,

      enrichment,
      legalEntityReview,
      verificationDocumentKind: classification.classificationStatus === "CANDIDATE" ? classification.suggestedKind : null,
      extractionLimited:
        extracted.previewLimited ||
        extracted.candidateLimitReached,

      supplierIdentityVerified: false as const,
      independentVerificationPerformedBySystem: false as const,
      administratorReviewRequired: true as const,
      externalAiUsed: false as const,
      automaticAction: false as const,
      writeEnabled: false as const,
    };
  } catch {
    return failure("EVIDENCE_READ_FAILED");
  }
}
