import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { authOptions } from "@/lib/authOptions";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import {
  findExistingFinancialRecords,
  type FinancialRecordSearch
} from "@/lib/epoch-ai/finance/existingFinancialRecords";

export const runtime = "nodejs";
export const maxDuration = 30;

const MAX_BODY_BYTES = 4096;
const privateHeaders = {
  "Cache-Control": "private, no-store"
};

function failure(
  message: string,
  status: number,
  extraHeaders: Record<string, string> = {}
) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: { ...privateHeaders, ...extraHeaders }
    }
  );
}

function parseSearch(value: unknown): FinancialRecordSearch | null {
  if (!value || typeof value !== "object" ||
      Array.isArray(value)) return null;

  const body = value as Record<string, unknown>;

  if (Object.keys(body).some(key =>
    !["invoiceNumber", "supplierName", "sha256"].includes(key)
  )) return null;

  if (typeof body.invoiceNumber !== "string") return null;

  const invoiceNumber = body.invoiceNumber.trim();

  if (!invoiceNumber ||
      invoiceNumber.length > 150 ||
      !/[\p{L}\p{N}]/u.test(invoiceNumber)) return null;

  if (body.supplierName !== undefined &&
      typeof body.supplierName !== "string") return null;

  const supplierName =
    typeof body.supplierName === "string"
      ? body.supplierName.trim()
      : "";

  if (supplierName.length > 250) return null;

  if (body.sha256 !== undefined &&
      typeof body.sha256 !== "string") return null;

  const sha256 = typeof body.sha256 === "string"
    ? body.sha256.trim().toLowerCase()
    : "";

  if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) return null;

  return {
    invoiceNumber,
    supplierName: supplierName || undefined,
    sha256: sha256 || undefined
  };
}

export async function POST(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) {
    denied.headers.set("Cache-Control", "private, no-store");
    return denied;
  }

  if (!isTrustedEpochAiOrigin(
    request.headers.get("origin"),
    process.env.NODE_ENV,
    process.env.EPOCH_ALLOWED_ORIGINS
  )) {
    return failure("Invalid request origin.", 403);
  }

  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    return failure("Authentication required.", 401);
  }

  const limit = checkRateLimit(
    `epoch-ai-existing-records:${session.user.id}`,
    20,
    10 * 60_000
  );

  if (!limit.allowed) {
    return failure(
      "Financial search rate limit reached.",
      429,
      { "Retry-After": String(limit.retryAfter) }
    );
  }

  const contentType = request.headers.get("content-type") ?? "";

  if (contentType.split(";")[0].trim().toLowerCase() !==
      "application/json") {
    return failure("Use a JSON financial search request.", 415);
  }

  let input: FinancialRecordSearch | null;

  try {
    if (!(await isRequestWithinLimit(request, MAX_BODY_BYTES))) {
      return failure("Financial search request is too large.", 413);
    }

    input = parseSearch(await request.json());
  } catch {
    return failure("Invalid financial search request.", 400);
  }

  if (!input) {
    return failure(
      "Enter a valid invoice reference and review the search fields.",
      400
    );
  }

  try {
    const result = await findExistingFinancialRecords(input);

    return NextResponse.json(result, {
      headers: privateHeaders
    });
  } catch (error) {
    console.error(
      "EPOCH_AI_EXISTING_FINANCIAL_RECORDS",
      error instanceof Error ? error.name : "Unknown"
    );

    return failure(
      "Existing financial records could not be searched.",
      503
    );
  }
}