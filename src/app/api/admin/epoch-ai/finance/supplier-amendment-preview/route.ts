import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { z } from "zod";

import { authOptions } from "@/lib/authOptions";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { loadSupplierContractAmendmentEvidence } from "@/lib/epoch-ai/finance/loadSupplierContractAmendmentEvidence";

import { operationalContactProposals } from "@/lib/epoch-ai/finance/supplierLegalEntityReview";

export const runtime = "nodejs";

const recordId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const inputSchema = z.object({
  supplierId: recordId,
  contractId: recordId,
}).strict();

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function reply(body: object, status = 200, extraHeaders = {}) {
  return NextResponse.json(body, {
    status,
    headers: { ...headers, ...extraHeaders },
  });
}

// Read-only proposal preparation. No proposal or supplier is persisted here.
// A future write endpoint must recompute evidence and verify the exact preview
// and current record again; this response is not an authorization token.
export async function POST(request: Request) {
  try {
    const denied = await requireAdminApiAccess();
    if (denied) {
      for (const [key, value] of Object.entries(headers)) {
        denied.headers.set(key, value);
      }
      return denied;
    }

    if (!isTrustedEpochAiOrigin(
      request.headers.get("origin"),
      process.env.NODE_ENV,
      process.env.EPOCH_ALLOWED_ORIGINS,
    )) {
      return reply({ error: "Invalid request origin." }, 403);
    }

    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return reply({ error: "Authentication required." }, 401);
    }

    const limit = checkRateLimit(
      `epoch-ai-supplier-amendment-preview:${session.user.id}`,
      10,
      10 * 60_000,
    );
    if (!limit.allowed) {
      return reply({ error: "Amendment preview limit reached." }, 429, {
        "Retry-After": String(limit.retryAfter),
      });
    }

    if (!(await isRequestWithinLimit(request, 4096))) {
      return reply({ error: "Request is too large." }, 413);
    }

    const parsed = inputSchema.safeParse(
      await request.json().catch(() => null),
    );
    if (!parsed.success) {
      return reply({ error: "Invalid amendment preview request." }, 400);
    }

    const evidence = await loadSupplierContractAmendmentEvidence(parsed.data);
    if (!evidence.ok) {
      switch (evidence.code) {
        case "SOURCE_NOT_FOUND":
        case "SUPPLIER_NOT_FOUND":
          return reply({ error: "Supplier or source not found." }, 404);
        case "SOURCE_CHANGED":
        case "SOURCE_SIZE_CHANGED":
          return reply({ error: "Source changed. Review the document again." }, 409);
        case "SIZE_LIMIT":
          return reply({ error: "Document exceeds the analysis limit." }, 413);
        case "UNSUPPORTED_FORMAT":
        case "INVALID_DOCUMENT_FORMAT":
        case "UNREADABLE_DOCUMENT":
          return reply({ error: "Document cannot be analyzed safely." }, 422);
        default:
          return reply({ error: "Amendment evidence could not be prepared." }, 500);
      }
    }

    if (
      evidence.supplierId !== parsed.data.supplierId ||
      evidence.sourceSupplierId !== parsed.data.supplierId ||
      evidence.sourceRecordId !== parsed.data.contractId ||
      evidence.sourceType !== "SUPPLIER_CONTRACT"
    ) {
      return reply({ error: "Evidence does not match the request." }, 409);
    }

    // Conservative first phase: limited extraction is informative only.
    // Do not prepare approval candidates from a potentially incomplete set.
    if (evidence.extractionLimited) {
      return reply({
        error: "Extraction limits reached. Manual document review required.",
        code: "EXTRACTION_LIMITED",
        writeEnabled: false,
      }, 422);
    }

    const contact = operationalContactProposals(evidence.enrichment.proposals);
    const proposals = contact.proposals.map((proposal) => ({
      fieldName: proposal.field,
      currentValue: proposal.currentValue,
      reason: proposal.reason,
      verificationPolicy: proposal.verificationPolicy,
      candidateValues: proposal.candidates.map((candidate) => ({
        candidateIndex: candidate.candidateIndex,
        value: candidate.value,
        sourceLine: candidate.sourceLine,
        attribution: candidate.attribution,
      })),
      selectedCandidateIndex: null,
      ownershipVerified: false,
      administratorReviewRequired: true,
    }));

    return reply({
      supplierId: evidence.supplierId,
      expectedSupplierUpdatedAt: evidence.supplierUpdatedAt.toISOString(),
      source: {
        type: evidence.sourceType,
        contractId: evidence.sourceRecordId,
        reference: evidence.sourceReference,
        version: evidence.sourceVersion,
        updatedAt: evidence.sourceUpdatedAt.toISOString(),
        fingerprint: evidence.sourceFingerprint,
      },
      proposals,
      summary: contact.summary,
      originalDocumentReviewRequired: true,
      independentEvidenceReviewRequired: true,
      administratorReviewRequired: true,
      supplierIdentityVerified: false,
      proposalPersisted: false,
      externalAiUsed: false,
      automaticAction: false,
      writeEnabled: false,
    });
  } catch (error) {
    console.error(
      "SUPPLIER_AMENDMENT_PREVIEW_ERROR",
      error instanceof Error ? error.name : "UnknownError",
    );
    return reply({ error: "Amendment preview could not be completed." }, 500);
  }
}
