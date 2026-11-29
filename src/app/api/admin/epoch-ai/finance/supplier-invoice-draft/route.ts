import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { extractSupplierInvoice, InvoiceExtractionError } from "@/lib/epoch-ai/finance/extractSupplierInvoice";
import { checkRateLimit } from "@/lib/rate-limit";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";

export const runtime = "nodejs";
export const maxDuration = 60;
const MAX_PDF_BYTES = 4 * 1024 * 1024;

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
  const limit = checkRateLimit(`epoch-ai-invoice:${session.user.id}`, 5, 10 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Invoice analysis rate limit reached." }, {
      status: 429, headers: { "Retry-After": String(limit.retryAfter) },
    });
  }

  let attachment: { fileName: string; content: string };
  try {
    if (!(await isRequestWithinLimit(request, MAX_PDF_BYTES + 16 * 1024))) {
      return NextResponse.json({ error: "Select an invoice PDF up to 4 MB for AI analysis." }, { status: 413 });
    }
    const file = (await request.formData()).get("file");
    if (!(file instanceof File) || !/\.pdf$/i.test(file.name) || file.size === 0 || file.size > MAX_PDF_BYTES) {
      return NextResponse.json({ error: "Select an invoice PDF up to 4 MB for AI analysis." }, { status: 400 });
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
      return NextResponse.json({ error: "Select a valid PDF invoice." }, { status: 400 });
    }
    attachment = { fileName: file.name, content: `data:application/pdf;base64,${bytes.toString("base64")}` };
  } catch {
    return NextResponse.json({ error: "Unable to read the uploaded invoice PDF." }, { status: 400 });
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
