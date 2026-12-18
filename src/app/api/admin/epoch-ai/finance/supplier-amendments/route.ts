import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { supplierAmendmentWritesEnabled } from "@/lib/epoch-ai/finance/supplierAmendmentReleaseGate";
import { applySupplierContractAmendment, supplierContractAmendmentApplyInputSchema } from "@/lib/epoch-ai/finance/applySupplierContractAmendment";
import { parseSupplierAmendmentHistory, parseSupplierAmendmentApplied } from "@/lib/epoch-ai/finance/supplierAmendmentHistoryClient";

import { isOperationalContactAmendmentField } from "@/lib/epoch-ai/finance/supplierLegalEntityReview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const recordId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const historyQuery = z.object({ supplierId: recordId, cursor: recordId.optional() }).strict();
const pageSize = 25;

function reply(body: object, status = 200, extraHeaders = {}) {
  return NextResponse.json(body, { status, headers: { ...headers, ...extraHeaders } });
}
async function authorizedActor(action: "history" | "apply", request: Request): Promise<{ denied: NextResponse; actorId?: never } | { actorId: string; denied?: never }> {
  const denied = await requireAdminApiAccess();
  if (denied) {
    for (const [key,value] of Object.entries(headers)) denied.headers.set(key, value);
    return { denied };
  }
  const origin = request.headers.get("origin");
  if ((action === "apply" || origin !== null) &&
      !isTrustedEpochAiOrigin(origin, process.env.NODE_ENV, process.env.EPOCH_ALLOWED_ORIGINS)) {
    return { denied: reply({ code: "INVALID_ORIGIN", error: "Invalid request origin." }, 403) };
  }
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return { denied: reply({ code: "INVALID_ORIGIN", error: "Invalid request origin." }, 403) };
  }
  const session = await getServerSession(authOptions);
  const actor = recordId.safeParse(session?.user?.id);
  if (!actor.success) return { denied: reply({ code: "AUTH_REQUIRED", error: "Authentication required." }, 401) };
  const limit = checkRateLimit(`epoch-ai-supplier-amendment-${action}:${actor.data}`, action === "apply" ? 10 : 60, 10 * 60_000);
  if (!limit.allowed) return { denied: reply({ code: "RATE_LIMIT", error: "Amendment request limit reached." }, 429, {
    "Retry-After": String(limit.retryAfter),
  }) };
  return { actorId: actor.data };
}

// Deliberately dormant until the separate migration and storage release review.
// The locked GET does not query the as-yet-unmigrated audit tables.
export async function GET(request: Request) {
  try {
    const auth = await authorizedActor("history", request);
    if (auth.denied) return auth.denied;
    const query = new URL(request.url).searchParams;
    const keys = [...query.keys()];
    if (keys.length !== new Set(keys).size) return reply({ error: "Invalid history request." }, 400);
    const parsed = historyQuery.safeParse(Object.fromEntries(query));
    if (!parsed.success) return reply({ error: "Invalid history request." }, 400);
    const { supplierId, cursor } = parsed.data;
    if (!supplierAmendmentWritesEnabled()) {
      return reply({ supplierId, writeEnabled: false, historyAvailable: false, events: [], nextCursor: null });
    }
    // Only completed, supplier-contract amendments are exposed. Both PROPOSED
    // and APPLIED records are retained in the immutable audit ledger.
    const base = { supplierId, eventType: "APPLIED", sourceType: "SUPPLIER_CONTRACT" };
    const after = cursor ? await db.supplierProfileAmendmentEvent.findFirst({
      where: { ...base, id: cursor }, select: { id: true },
    }) : null;
    if (cursor && !after) return reply({ error: "Invalid history cursor." }, 400);
    const rows = await db.supplierProfileAmendmentEvent.findMany({
      where: base,
      ...(after ? { cursor: { id: after.id }, skip: 1 } : {}),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: pageSize + 1,
      select: {
        id: true, proposalId: true, fieldName: true, previousValue: true, newValue: true,
        actorId: true, actor: { select: { fullName: true } }, createdAt: true,
        sourceType: true, sourceContractId: true, sourceReference: true, sourceLine: true,
        sourceFingerprint: true, verificationMethod: true, verificationReference: true, verificationStatus: true,
      },
    });
    const events = rows.slice(0, pageSize).map(({ id, actor, createdAt, ...row }) => ({
      eventId: id, actorName: actor.fullName, createdAt: createdAt.toISOString(), ...row,
    }));
    const body = { supplierId, writeEnabled: true, historyAvailable: true, events,
      nextCursor: rows.length > pageSize ? events[events.length - 1].eventId : null };
    if (!parseSupplierAmendmentHistory(body, supplierId)) return reply({ error: "Amendment history could not be verified." }, 503);
    return reply(body);
  } catch {
    return reply({ error: "Amendment history unavailable." }, 503);
  }
}

const errors: Record<string, [number, string]> = {
  WRITE_RELEASE_LOCKED: [503, "Supplier amendment approval is not released."],
  INVALID_APPROVAL: [400, "Invalid amendment approval."],
  LEGAL_ENTITY_REVIEW_REQUIRED: [422, "Legal identity, tax and document addresses require separate legal entity review."],
  ADMIN_REQUIRED: [403, "Active administrator access required."],
  CRM_CHANGED: [409, "Supplier information changed. Prepare a fresh review."],
  SOURCE_CHANGED: [409, "Source document changed. Prepare a fresh review."],
  SOURCE_SIZE_CHANGED: [409, "Source document changed. Prepare a fresh review."],
  CONCURRENT_CHANGE_REVIEW_REQUIRED: [409, "A concurrent change was detected. Prepare a fresh review."],
  IDENTITY_COLLISION_REVIEW_REQUIRED: [409, "Another supplier has a matching legal identity. Review in CRM before proceeding."],
  CANDIDATE_MISMATCH: [409, "The selected evidence changed. Prepare a fresh review."],
  AMBIGUOUS_CANDIDATES: [422, "Conflicting evidence requires manual review."],
  VERIFICATION_METHOD_NOT_ALLOWED: [422, "The selected verification method is not permitted for this field."],
  EXTRACTION_LIMITED: [422, "Document extraction limitations require manual review."],
  SOURCE_NOT_FOUND: [404, "Supplier or source unavailable."],
  SUPPLIER_NOT_FOUND: [404, "Supplier or source unavailable."],
  NO_CHANGE_REQUIRED: [409, "No field change is required."],
  AMENDMENT_NOT_APPLIED: [503, "Amendment could not be confirmed. Check history and the current CRM before retrying."],
};
export async function POST(request: Request) {
  try {
    const auth = await authorizedActor("apply", request);
    if (auth.denied) return auth.denied;
    // Never parse an approval or invoke the service while release is closed.
    if (!supplierAmendmentWritesEnabled()) {
      return reply({ code: "WRITE_RELEASE_LOCKED", error: "Supplier amendment approval is not released." }, 503);
    }
    if (!(await isRequestWithinLimit(request, 8192))) return reply({ code: "SIZE_LIMIT", error: "Request is too large." }, 413);
    const input = supplierContractAmendmentApplyInputSchema.safeParse(await request.json().catch(() => null));
    if (!input.success) return reply({ code: "INVALID_APPROVAL", error: "Invalid amendment approval." }, 400);
    if (!isOperationalContactAmendmentField(input.data.fieldName)) {
      const [status, error] = errors.LEGAL_ENTITY_REVIEW_REQUIRED;
      return reply({ code: "LEGAL_ENTITY_REVIEW_REQUIRED", error }, status);
    }
    const outcome = await applySupplierContractAmendment(auth.actorId, input.data);
    if (!outcome.ok) {
      const known = Object.prototype.hasOwnProperty.call(errors, outcome.code) ? errors[outcome.code] : null;
      const [status, error] = known ?? errors.AMENDMENT_NOT_APPLIED;
      return reply({ code: known ? outcome.code : "AMENDMENT_NOT_APPLIED", error }, status);
    }
    const response = { ...outcome, updatedAt: outcome.updatedAt.toISOString() };
    if (!parseSupplierAmendmentApplied(response, input.data.supplierId, input.data.fieldName)) {
      return reply({ code: "AMENDMENT_NOT_APPLIED", error: errors.AMENDMENT_NOT_APPLIED[1] }, 503);
    }
    return reply(response);
  } catch {
    return reply({ code: "AMENDMENT_NOT_APPLIED", error: errors.AMENDMENT_NOT_APPLIED[1] }, 503);
  }
}
