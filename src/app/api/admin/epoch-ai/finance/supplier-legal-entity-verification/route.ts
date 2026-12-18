import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/authOptions";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { officialVerificationApprovalSchema, verificationRequestSchema } from "@/lib/epoch-ai/finance/supplierLegalEntityVerification";
import { reviewSupplierLegalEntityVerification } from "@/lib/epoch-ai/finance/readSupplierLegalEntityVerification";

import { approveSupplierOfficialVerification } from "@/lib/epoch-ai/finance/approveSupplierOfficialVerification";
import { officialVerificationPilotEnabled } from "@/lib/epoch-ai/finance/supplierLegalEntityVerificationPilot";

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
    const limit = checkRateLimit(`epoch-ai-legal-entity-verification:${session.user.id}`, 20, 10 * 60_000);
    if (!limit.allowed) return reply({ error: "Review limit reached." }, 429, { "Retry-After": String(limit.retryAfter) });
    if (!(await isRequestWithinLimit(request, 8192))) return reply({ error: "Request is too large." }, 413);
    const body = await request.json().catch(() => null);
    const approval = officialVerificationApprovalSchema.safeParse(body);
    const parsed = verificationRequestSchema.safeParse(body);
    if (!approval.success && !parsed.success) return reply({ error: "Invalid verification review request.", writeEnabled: false }, 400);
    if (approval.success && !officialVerificationPilotEnabled()) return reply({ error: "Official verification release is locked.", code: "WRITE_RELEASE_LOCKED", writeEnabled: false }, 503);
    const result = approval.success
      ? await approveSupplierOfficialVerification(session.user.id, approval.data)
      : parsed.success ? await reviewSupplierLegalEntityVerification(parsed.data) : {ok:false as const,code:"INVALID_APPROVAL"};
    if (result.ok) return reply(result);
    const code = result.code;
    const status = ["TARGET_NOT_FOUND","SOURCE_NOT_FOUND","SUPPLIER_NOT_FOUND"].includes(code) ? 404
      : ["CRM_CHANGED","SOURCE_CHANGED","SOURCE_SIZE_CHANGED","EVIDENCE_CHANGED","DUPLICATE_REVIEW_REQUIRED","CONCURRENT_CHANGE"].includes(code) ? 409
      : ["ADMIN_REQUIRED","PILOT_SCOPE_REQUIRED"].includes(code) ? 403
      : code === "WRITE_RELEASE_LOCKED" ? 503
      : ["INVALID_SNAPSHOT","INVALID_RESPONSE","SAVE_OUTCOME_UNKNOWN","WRITE_VERIFICATION_FAILED"].includes(code) ? 500 : 422;
    return reply({ error: code === "SAVE_OUTCOME_UNKNOWN" ? "Save outcome unknown. Refresh audit history before any further action; do not resubmit." : "Verification review could not be completed. Refresh the current evidence.", code, writeEnabled: false }, status);
  } catch (error) {
    console.error("SUPPLIER_LEGAL_ENTITY_VERIFICATION_ERROR", error instanceof Error ? error.name : "UnknownError");
    return reply({ error: "Verification review unavailable.", writeEnabled: false }, 500);
  }
}
