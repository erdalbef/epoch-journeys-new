import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { requireFinancialAiAuthorization } from "@/lib/security/financialAiAuthorization";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { extractSupplierInvoice, InvoiceExtractionError } from "@/lib/epoch-ai/finance/extractSupplierInvoice";
import {
  invoiceMimeTypeFromFilename,
  isInvoiceMimeType,
  MAX_INVOICE_DRAFT_BYTES,
  prepareInvoiceDocument,
  type InvoiceDocument,
} from "@/lib/epoch-ai/finance/invoiceDocument";
import { checkRateLimit } from "@/lib/rate-limit";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";

export const runtime = "nodejs";
export const maxDuration = 60;
const INVOICE_UPLOAD_MESSAGE = "Select a PDF, JPG, PNG or WEBP invoice up to 4 MB for AI analysis.";

export async function POST(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;
  if (!isTrustedEpochAiOrigin(request.headers.get("origin"), process.env.NODE_ENV, process.env.EPOCH_ALLOWED_ORIGINS)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const transmissionDenied = requireFinancialAiAuthorization(request);
  if (transmissionDenied) return transmissionDenied;

  const limit = checkRateLimit(`epoch-ai-invoice:${session.user.id}`, 5, 10 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Invoice analysis rate limit reached." }, {
      status: 429, headers: { "Retry-After": String(limit.retryAfter) },
    });
  }

  let attachment: InvoiceDocument | null;
  try {
    if (!(await isRequestWithinLimit(request, MAX_INVOICE_DRAFT_BYTES + 16 * 1024))) {
      return NextResponse.json({ error: INVOICE_UPLOAD_MESSAGE }, { status: 413 });
    }
    const file = (await request.formData()).get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: INVOICE_UPLOAD_MESSAGE }, { status: 400 });
    }
    if (file.size > MAX_INVOICE_DRAFT_BYTES) {
      return NextResponse.json({ error: INVOICE_UPLOAD_MESSAGE }, { status: 413 });
    }
    const mimeType = isInvoiceMimeType(file.type) ? file.type : invoiceMimeTypeFromFilename(file.name);
    if (!mimeType) {
      return NextResponse.json({ error: INVOICE_UPLOAD_MESSAGE }, { status: 400 });
    }
    attachment = prepareInvoiceDocument(file.name, mimeType, Buffer.from(await file.arrayBuffer()));
  } catch {
    return NextResponse.json({ error: "Unable to read the uploaded invoice." }, { status: 400 });
  }
  if (!attachment) {
    return NextResponse.json({ error: "Select a valid PDF, JPG, PNG or WEBP invoice." }, { status: 400 });
  }

  try {
    const draft = await extractSupplierInvoice(attachment);
    const supplierName = draft.supplierName?.trim();
    const invoiceNumber = draft.invoiceNumber?.trim();
    const possibleDuplicates = supplierName && invoiceNumber ? await db.supplierPayable.findMany({
      where: {
        supplierInvoiceNumber: { equals: invoiceNumber, mode: "insensitive" },
        OR: [
          { supplierNameSnapshot: { equals: supplierName, mode: "insensitive" } },
          { supplier: { name: { equals: supplierName, mode: "insensitive" } } },
        ],
      },
      take: 5,
      select: { id: true, title: true },
    }) : [];
    return NextResponse.json({ draft, possibleDuplicates }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof InvoiceExtractionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof Error && error.name === "AbortError") {
      return NextResponse.json({ error: "Invoice analysis timed out. Try again or enter the details manually." }, { status: 504 });
    }
    console.error("EPOCH_AI_INVOICE_DRAFT_ERROR", error instanceof Error ? error.name : "Unknown");
    return NextResponse.json({ error: "Unable to prepare the invoice draft." }, { status: 500 });
  }
}
