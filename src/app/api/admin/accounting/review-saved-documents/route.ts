import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { reviewSavedDocuments } from "@/lib/accounting/reviewSavedDocuments";
import { authOptions } from "@/lib/authOptions";
import { isTrustedEpochAiOrigin } from "@/lib/epoch-ai/trustedOrigin";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;

  if (!isTrustedEpochAiOrigin(request.headers.get("origin"), {
    nextAuthUrl: process.env.NEXTAUTH_URL,
    publicAppUrl: process.env.NEXT_PUBLIC_APP_URL,
    allowedOrigin: process.env.EPOCH_AI_ALLOWED_ORIGIN,
  })) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });

  const { searchParams } = new URL(request.url);
  const year = Number(searchParams.get("year"));
  const month = Number(searchParams.get("month"));
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
    return NextResponse.json({ error: "Invalid accounting period." }, { status: 400 });
  }

  try {
    const userId = (await getServerSession(authOptions))?.user?.id;
    if (!userId) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const result = searchParams.get("scope") === "finance"
      ? await reviewSavedDocuments(year, month, userId, true)
      : await reviewSavedDocuments(year, month, userId);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("EPOCH_ACCOUNTING_DOCUMENT_REVIEW_FAILED", error instanceof Error ? error.name : "Unknown");
    return NextResponse.json({ error: "Saved document review is temporarily unavailable." }, { status: 503 });
  }
}
