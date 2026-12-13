import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { requireFinancialAiAuthorization } from "@/lib/security/financialAiAuthorization";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";

import { authOptions } from "@/lib/authOptions";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { auditSupplierInvoice } from "@/lib/epoch-ai/finance/supplierInvoiceAudit";
import { loadSupplierInvoice } from "@/lib/epoch-ai/finance/loadSupplierInvoice";

import { compareInvoiceAmounts } from "@/lib/epoch-ai/finance/compareInvoiceAmounts";
import { extractSupplierInvoice, InvoiceExtractionError } from "@/lib/epoch-ai/finance/extractSupplierInvoice";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;

  if (!isTrustedEpochAiOrigin(request.headers.get("origin"), process.env.NODE_ENV, process.env.EPOCH_ALLOWED_ORIGINS)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const session = await getServerSession(authOptions);
  const userId = session?.user?.id;

  if (!userId) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 },
    );
  }

  const transmissionDenied = requireFinancialAiAuthorization(request);
  if (transmissionDenied) return transmissionDenied;

  const key = process.env.OPENAI_API_KEY;

  if (!key) {
    return NextResponse.json(
      { error: "Epoch AI is not configured." },
      { status: 503 },
    );
  }

  const limit = checkRateLimit(
    `epoch-ai-invoice:${userId}`,
    5,
    10 * 60 * 1000,
  );

  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Invoice analysis rate limit reached." },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfter) },
      },
    );
  }

  try {
    if (!(await isRequestWithinLimit(request, 2048))) {
      return NextResponse.json(
        { error: "Request is too large." },
        { status: 413 },
      );
    }

    const rawBody = await request.text();

    let body: unknown;

    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request." },
        { status: 400 },
      );
    }

    const payableId =
      body !== null &&
      typeof body === "object" &&
      "payableId" in body
        ? body.payableId
        : null;

    if (
      typeof payableId !== "string" ||
      !payableId.trim() ||
      payableId.length > 128
    ) {
      return NextResponse.json(
        { error: "A valid payable ID is required." },
        { status: 400 },
      );
    }

    const preliminary = await auditSupplierInvoice(payableId);
    const invoice = await loadSupplierInvoice(payableId);

    if (invoice.status !== "READY") {
      const errors = {
        MISSING: "Link a supplier invoice to this payable to analyze it.",
        MULTIPLE: "Multiple supplier invoices are linked. Review which amount each invoice covers.",
        UNSUPPORTED: "The linked invoice must be a valid private PDF, JPG, PNG or WEBP file up to 6 MB.",
      };
      return NextResponse.json(
        {
          error: errors[invoice.status],
          verificationStatus: "PRELIMINARY",
          fullyVerified: false,
          preliminary,
        },
        {
          status: 422,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }
    const { document } = invoice;
    const extraction = await extractSupplierInvoice(document);

    const financialComparison = compareInvoiceAmounts({
      invoiceAmount: extraction.documentType !== "CREDIT_NOTE" && extraction.evidence?.trim()
        ? extraction.invoiceTotal
        : null,
      invoiceCurrency: extraction.currency,
      approvedAmount: preliminary.financials.approvedAmount,
      payableCurrency: preliminary.currency,
      contractedAmount: preliminary.financials.contractedAmount,
    });

    const contractedException =
      financialComparison.contractedVariance !== null &&
      financialComparison.contractedVariance !== "0.00";

    const lines = [
      "FINANCIAL AUDIT - PRELIMINARY",
      "",
      "Supplier: " + (extraction.supplierName ?? "Not established"),
      "Invoice: " + (extraction.invoiceNumber ?? "Not established"),
      "Invoice date: " + (extraction.invoiceDate ?? "Not established"),
      "Invoice total: " +
        (extraction.invoiceTotal ?? "Not established") +
        " " +
        (extraction.currency ?? ""),
      "Approved payable: " +
        preliminary.financials.approvedAmount +
        " " +
        preliminary.currency,
      "Financial result: " + financialComparison.status,
      "Approved amount variance: " +
        (financialComparison.variance ?? "Not calculable"),
      "Reason: " + financialComparison.reason,
      "Contracted amount variance: " +
        (financialComparison.contractedVariance ?? "Not calculable"),
      "Contracted amount exception: " +
        (contractedException ? "YES - requires review" : "None calculated"),
      "",
      "Invoice evidence: " +
        (extraction.evidence ?? "Insufficient extraction evidence"),
      "Commercial agreement: NOT VERIFIED from source documents.",
      "Overall verification: PRELIMINARY.",
      "Next action: Review extracted invoice fields and accepted supplier terms.",
    ];

    const analysis = lines.join("\n");

    return NextResponse.json(
      {
        verificationStatus: "PRELIMINARY",
        fullyVerified: false,
        payableId,
        documentsExamined: [{ id: document.id, fileName: document.fileName }],
        preliminary,
        extraction,
        financialComparison,
        commercialEvidenceStatus: "NOT_VERIFIED",
        analysis,
      },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    if (error instanceof InvoiceExtractionError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    if (
      error instanceof Error &&
      error.message === "Supplier payable not found."
    ) {
      return NextResponse.json(
        { error: "Supplier payable not found." },
        { status: 404 },
      );
    }

    if (
      error instanceof Error &&
      (error.name === "AbortError" ||
        error.name === "TimeoutError")
    ) {
      return NextResponse.json(
        { error: "Invoice analysis timed out." },
        { status: 504 },
      );
    }

    console.error(
      "EPOCH_AI_INVOICE_ANALYSIS_ERROR",
      error instanceof Error ? error.name : "Unknown",
    );

    return NextResponse.json(
      { error: "Unable to analyze supplier invoice." },
      { status: 500 },
    );
  }
}
