import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { requireFinancialAiAuthorization } from "@/lib/security/financialAiAuthorization";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";

import { MAX_INVOICE_DRAFT_BYTES } from "@/lib/epoch-ai/finance/invoiceDocument";
import { findLegacyAccountingOriginal, hashFinanceOriginal } from "@/lib/accounting/accountingUploadDuplicate";
import { prepareAccountingDocument } from "@/lib/epoch-ai/finance/prepareAccountingDocument";
import { authOptions } from "@/lib/authOptions";
import { findDocumentBankCandidates } from "@/lib/epoch-ai/finance/findDocumentBankCandidates";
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
    const transmissionDenied = requireFinancialAiAuthorization(request);
    if (transmissionDenied) return transmissionDenied;
    if (!(await isRequestWithinLimit(request, MAX_INVOICE_DRAFT_BYTES + 64 * 1024))) {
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
    const bytes = file ? new Uint8Array(await file.arrayBuffer()) : null;
    const document = file && bytes ? await prepareFinanceDocument(file.name, bytes)
      : await loadSavedFinanceDocument(savedId ?? "", userId);
    const hash = file && bytes && /\.(pdf|docx|xls|xlsx|csv|jpe?g|png)$/i.test(file.name)
      ? hashFinanceOriginal(bytes) : null;
    const [assessment, legacyOriginal] = await Promise.all([
      assessFinanceDocument(document, savedId),
      file && hash ? findLegacyAccountingOriginal(hash, file) : null,
    ]);
    const [accountingUpload, bankCandidates] = await Promise.all([
      file && hash && assessment.module !== "statement"
        ? prepareAccountingDocument(assessment, file.name, hash, legacyOriginal) : null,
      findDocumentBankCandidates(assessment).catch(() => null),
    ]);
    return NextResponse.json({ ...assessment, accountingUpload, bankCandidates }, { headers: privateHeaders });
  } catch (error) {
    if (error instanceof FinanceDocumentInputError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("EPOCH_AI_FINANCE_DOCUMENT_ASSESSMENT", error instanceof Error ? error.name : "Unknown");
    return NextResponse.json({ error: "The document assessment could not be completed." }, { status: 503 });
  }
}

export type FinanceDocumentReview = Awaited<ReturnType<typeof assessFinanceDocument>> & {
  accountingUpload: Awaited<ReturnType<typeof prepareAccountingDocument>> | null;
  bankCandidates: Awaited<ReturnType<typeof findDocumentBankCandidates>> | null;
};
