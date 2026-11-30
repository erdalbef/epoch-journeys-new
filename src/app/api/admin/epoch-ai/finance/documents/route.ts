import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { MAX_INVOICE_DRAFT_BYTES } from "@/lib/epoch-ai/finance/invoiceDocument";
import { authOptions } from "@/lib/authOptions";
import { assessFinanceDocument } from "@/lib/epoch-ai/finance/assessFinanceDocument";
import {
  FinanceDocumentInputError, loadSavedFinanceDocument, prepareFinanceDocument, searchSavedFinanceDocuments,
} from "@/lib/epoch-ai/finance/financeDocumentInput";
import { checkEpochAiRateLimit } from "@/lib/epoch-ai/aiRateLimit";
import { isTrustedEpochAiOrigin } from "@/lib/epoch-ai/trustedOrigin";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

export const runtime = "nodejs";
export const maxDuration = 60;

const privateHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;
  try {
    const query = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 150);
    return NextResponse.json({ results: await searchSavedFinanceDocuments(query) }, { headers: privateHeaders });
  } catch (error) {
    console.error("EPOCH_AI_FINANCE_DOCUMENT_SEARCH", error instanceof Error ? error.name : "Unknown");
    return NextResponse.json({ error: "Saved Finance documents could not be listed." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;
  if (!isTrustedEpochAiOrigin(request.headers.get("origin"), {
    nextAuthUrl: process.env.NEXTAUTH_URL,
    publicAppUrl: process.env.NEXT_PUBLIC_APP_URL,
    allowedOrigin: process.env.EPOCH_AI_ALLOWED_ORIGIN,
  })) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });

  try {
    const userId = (await getServerSession(authOptions))?.user?.id;
    if (!userId) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (Number(request.headers.get("content-length")) > MAX_INVOICE_DRAFT_BYTES + 64 * 1024) {
      return NextResponse.json({ error: "Choose a document up to 4 MB." }, { status: 413 });
    }
    const limit = await checkEpochAiRateLimit(userId);
    if (!limit.allowed) return NextResponse.json({ error: "AI request limit reached. Try again later." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } });
    const form = await request.formData();
    const id = form.get("savedDocumentId");
    const savedId = typeof id === "string" && id.trim().length <= 128 ? id.trim() || null : null;
    const rawFile = form.get("document");
    const file = rawFile instanceof File && rawFile.size ? rawFile : null;
    if ((!savedId && !file) || (savedId && file)) {
      return NextResponse.json({ error: "Select one saved document or one upload." }, { status: 400 });
    }
    if (file && file.size > MAX_INVOICE_DRAFT_BYTES) {
      return NextResponse.json({ error: "Choose a document up to 4 MB." }, { status: 413 });
    }
    const document = file ? await prepareFinanceDocument(file.name, new Uint8Array(await file.arrayBuffer()))
      : await loadSavedFinanceDocument(savedId ?? "", userId);
    const assessment = await assessFinanceDocument(document, savedId);
    return NextResponse.json(assessment, { headers: privateHeaders });
  } catch (error) {
    if (error instanceof FinanceDocumentInputError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("EPOCH_AI_FINANCE_DOCUMENT_ASSESSMENT", error instanceof Error ? error.name : "Unknown");
    return NextResponse.json({ error: "The document assessment could not be completed." }, { status: 503 });
  }
}
