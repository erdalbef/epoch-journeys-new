import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { z } from "zod";

import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { readSupplierContractFile } from "@/lib/storage/supplierContractFileStorage";
import { readPdfTextRows } from "@/lib/documents/pdfTextRows";
import { readWordDocument } from "@/lib/documents/readOfficeDocument";
import { classifySupplierDocument } from "@/lib/epoch-ai/finance/classifySupplierDocument";
import { extractSupplierInformation } from "@/lib/epoch-ai/finance/extractSupplierInformation";
import { compareSupplierInformation } from "@/lib/epoch-ai/finance/compareSupplierInformation";

export const runtime = "nodejs";

const MAX_ANALYSIS_BYTES = 4 * 1024 * 1024;

const recordId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);

const inputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("LIST"),
    supplierId: recordId,
  }).strict(),

  z.object({
    action: z.literal("REVIEW"),
    supplierId: recordId,
    contractId: recordId,
  }).strict(),
]);

const contractSelect = {
  id: true,
  title: true,
  status: true,
  version: true,
  originalFileName: true,
  documentUrl: true,
  fileSize: true,
} as const;

function reply(
  body: object,
  status = 200,
  headers: Record<string, string> = {},
) {
  return NextResponse.json(body, {
    status,
    headers: {
      ...headers,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(request: Request) {
  try {
    const denied = await requireAdminApiAccess();

    if (denied) {
      denied.headers.set("Cache-Control", "private, no-store");
      return denied;
    }

    if (!isTrustedEpochAiOrigin(
      request.headers.get("origin"),
      process.env.NODE_ENV,
      process.env.EPOCH_ALLOWED_ORIGINS,
    )) {
      return reply({ error: "Invalid request origin." }, 403);
    }

    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return reply({ error: "Authentication required." }, 401);
    }

    const limit = checkRateLimit(
      `epoch-ai-supplier-document-review:${session.user.id}`,
      10,
      10 * 60_000,
    );

    if (!limit.allowed) {
      return reply(
        { error: "Document review limit reached." },
        429,
        { "Retry-After": String(limit.retryAfter) },
      );
    }

    if (!(await isRequestWithinLimit(request, 4096))) {
      return reply({ error: "Request is too large." }, 413);
    }

    const parsed = inputSchema.safeParse(
      await request.json().catch(() => null),
    );

    if (!parsed.success) {
      return reply({ error: "Invalid document review request." }, 400);
    }

    const input = parsed.data;

    if (input.action === "LIST") {
      const rows = await db.supplierContract.findMany({
        where: { supplierId: input.supplierId },
        select: contractSelect,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: 11,
      });

      return reply({
        supplierId: input.supplierId,
        contracts: rows.slice(0, 10).map(({
          documentUrl,
          ...metadata
        }) => ({
          ...metadata,
          hasStoredFile: Boolean(documentUrl),
        })),
        truncated: rows.length > 10,
        contentsExamined: false,
        automaticAction: false,
      });
    }

    const contract = await db.supplierContract.findFirst({
      where: {
        id: input.contractId,
        supplierId: input.supplierId,
      },
      select: contractSelect,
    });

    if (!contract?.documentUrl) {
      return reply({ error: "Stored contract document not found." }, 404);
    }

    const base = {
      supplierId: input.supplierId,
      contractId: contract.id,
      registeredKind: "CONTRACT",
      supplierInformation: null,
      crmComparison: null,
      supplierIdentityContext: null,
      externalAiUsed: false,
      automaticAction: false,
      administratorReviewRequired: true,
    };

    const extension = contract.originalFileName
      ?.split(".").pop()?.toLowerCase();

    if (extension !== "pdf" && extension !== "docx") {
      return reply({
        ...base,
        reviewStatus: "UNSUPPORTED_FORMAT",
        classification: null,
      });
    }

    if (
      contract.fileSize !== null &&
      contract.fileSize > MAX_ANALYSIS_BYTES
    ) {
      return reply({
        ...base,
        reviewStatus: "SIZE_LIMIT",
        classification: null,
      });
    }

    const bytes = await readSupplierContractFile(
      contract.documentUrl,
      input.supplierId,
    );

    if (bytes.length > MAX_ANALYSIS_BYTES) {
      return reply({
        ...base,
        reviewStatus: "SIZE_LIMIT",
        classification: null,
      });
    }

    let text: string;

    try {
      if (!bytes.length) {
        throw new Error("Empty document");
      }

      if (extension === "pdf") {
        const pages = await readPdfTextRows(bytes, {
          maxPages: 15,
        });

        text = pages
          .flatMap((page) => page.map((row) => row.join(" ")))
          .join("\n");
      } else {
        const sections = await readWordDocument(bytes);

        text = sections.flatMap(({ blocks }) =>
          blocks.flatMap((block) =>
            "text" in block
              ? [block.text]
              : block.rows.map((row) => row.join(" ")),
          ),
        ).join("\n");
      }

      if (!text.trim()) {
        throw new Error("No readable text");
      }
    } catch {
      return reply({
        ...base,
        reviewStatus: "UNREADABLE",
        classification: null,
      });
    }

    const crm = await db.supplier.findUnique({
      where: { id: input.supplierId },
      select: {
        name: true,
        type: true,
        hotelGroup: {
          select: {
            id: true,
            name: true,
          },
        },
        legalName: true,
        taxNumber: true,
        address: true,
        postalCode: true,
        website: true,
        email: true,
        phone: true,
      },
    });

    if (!crm) {
      return reply({
        error: "Supplier CRM record not found.",
      }, 404);
    }

    const supplierInformation =
      extractSupplierInformation(text);

    const crmComparison = compareSupplierInformation(
      supplierInformation.candidates,
      crm,
    );

    return reply({
      ...base,
      reviewStatus: "CLASSIFICATION_PREVIEW",
      classification: classifySupplierDocument(text, "CONTRACT"),
      supplierInformation,
      crmComparison,
      supplierIdentityContext: {
        supplierName: crm.name,
        supplierType: crm.type,
        registeredLegalName: crm.legalName,
        hotelGroup: crm.type === "HOTEL" && crm.hotelGroup
          ? {
              id: crm.hotelGroup.id,
              name: crm.hotelGroup.name,
            }
          : null,
        source: "REGISTERED_SUPPLIER_CRM",
        commercialAffiliationOnly: true,
        legalIdentityVerified: false,
        paymentBeneficiaryVerified: false,
        administratorReviewRequired: true,
        automaticAction: false,
      },
    });
  } catch (error) {
    console.error(
      "SUPPLIER_DOCUMENT_REVIEW_ERROR",
      error instanceof Error ? error.name : "Unknown",
    );

    return reply({
      error: "Supplier document review could not be completed.",
    }, 500);
  }
}