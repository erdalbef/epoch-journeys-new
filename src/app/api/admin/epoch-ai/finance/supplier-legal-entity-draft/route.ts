import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/authOptions";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { legalEntityDraftRequestSchema } from "@/lib/epoch-ai/finance/supplierLegalEntityDraft";
import { prepareSupplierLegalEntityDraft, checkSupplierLegalEntityDraft } from "@/lib/epoch-ai/finance/supplierLegalEntityDraftService";

import { registerSupplierLegalEntityDraft } from "@/lib/epoch-ai/finance/registerSupplierLegalEntityDraft";
import { legalEntityDraftWritesEnabled } from "@/lib/epoch-ai/finance/supplierLegalEntityDraftPilot";

import { readSupplierLegalEntityHistory } from "@/lib/epoch-ai/finance/readSupplierLegalEntityHistory";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
function reply(body: object, status = 200, extraHeaders = {}) {
  return NextResponse.json(body, { status, headers: { ...headers, ...extraHeaders } });
}

export async function POST(request: Request) {
  try {
    const denied = await requireAdminApiAccess();
    if (denied) {
      for (const [key, value] of Object.entries(headers)) denied.headers.set(key, value);
      return denied;
    }
    if (request.headers.get("sec-fetch-site") === "cross-site" ||
        !isTrustedEpochAiOrigin(request.headers.get("origin"), process.env.NODE_ENV, process.env.EPOCH_ALLOWED_ORIGINS)) {
      return reply({ error: "Invalid request origin." }, 403);
    }
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) return reply({ error: "Authentication required." }, 401);
    const limit = checkRateLimit(`epoch-ai-legal-entity-draft:${session.user.id}`, 20, 10 * 60_000);
    if (!limit.allowed) return reply({ error: "Review limit reached." }, 429, { "Retry-After": String(limit.retryAfter) });
    if (!(await isRequestWithinLimit(request, 8192))) return reply({ error: "Request is too large." }, 413);
    const parsed = legalEntityDraftRequestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return reply({ error: "Invalid legal entity draft request." }, 400);
    if (parsed.data.action === "REGISTER" && !legalEntityDraftWritesEnabled()) {
      return reply({ error: "Draft registration release is locked.", code: "WRITE_RELEASE_LOCKED", writeEnabled: false }, 503);
    }
    const result = parsed.data.action === "PREPARE"
      ? await prepareSupplierLegalEntityDraft(parsed.data.supplierId, parsed.data.contractId)
      : parsed.data.action === "CHECK" ? await checkSupplierLegalEntityDraft(parsed.data.input)
      : parsed.data.action === "HISTORY" ? await readSupplierLegalEntityHistory(parsed.data.supplierId)
      : await registerSupplierLegalEntityDraft(session.user.id, { input: parsed.data.input, approved: parsed.data.approved, approval: parsed.data.approval });
    if (result.ok) return reply(result);
    const { code } = result;
    const status = ["SOURCE_NOT_FOUND", "SUPPLIER_NOT_FOUND"].includes(code) ? 404
      : ["SOURCE_CHANGED", "SOURCE_SIZE_CHANGED", "CRM_CHANGED", "DUPLICATE_REVIEW_REQUIRED", "CONCURRENT_CHANGE", "EXISTING_IDENTITY_CHANGED"].includes(code) ? 409
      : ["ADMIN_REQUIRED", "PILOT_SCOPE_REQUIRED"].includes(code) ? 403
      : code === "WRITE_RELEASE_LOCKED" ? 503
      : code === "INVALID_APPROVAL" ? 400
      : code === "SIZE_LIMIT" ? 413
      : ["UNSUPPORTED_FORMAT", "INVALID_DOCUMENT_FORMAT", "UNREADABLE_DOCUMENT", "EXTRACTION_LIMITED",
        "ROLE_REVIEW_REQUIRED", "ADDRESS_ROLE_MISMATCH", "CANDIDATE_MISMATCH", "VAT_REVIEW_REQUIRED"].includes(code) ? 422 : 500;
    return reply({ error: "Legal entity draft action could not be completed. Review the original evidence and current CRM.", code, writeEnabled: false }, status);
  } catch (error) {
    console.error("SUPPLIER_LEGAL_ENTITY_DRAFT_ERROR", error instanceof Error ? error.name : "UnknownError");
    return reply({ error: "Legal entity draft review could not be completed.", writeEnabled: false }, 500);
  }
}
