import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { z } from "zod";

import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";

export const runtime = "nodejs";

const searchSchema = z.object({
  supplierName: z.string().trim().min(1).max(200),
}).strict();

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
      `epoch-ai-supplier-crm:${session.user.id}`,
      20,
      10 * 60_000,
    );

    if (!limit.allowed) {
      return reply(
        { error: "Supplier search rate limit reached." },
        429,
        { "Retry-After": String(limit.retryAfter) },
      );
    }

    if (!(await isRequestWithinLimit(request, 4096))) {
      return reply({ error: "Search request is too large." }, 413);
    }

    const parsed = searchSchema.safeParse(
      await request.json().catch(() => null),
    );

    if (!parsed.success) {
      return reply({ error: "Enter a valid supplier name." }, 400);
    }

    const { supplierName } = parsed.data;

    const candidates = await db.supplier.findMany({
      where: {
        OR: [
          { name: { equals: supplierName, mode: "insensitive" } },
          { legalName: { equals: supplierName, mode: "insensitive" } },
        ],
      },
      select: {
        id: true,
        name: true,
        legalName: true,
        type: true,
        status: true,
        country: true,
        city: true,
        defaultCurrency: true,
        taxNumber: true,
        address: true,
        postalCode: true,
        website: true,
        email: true,
        phone: true,
        paymentTerms: true,
        cancellationTerms: true,
        _count: {
          select: {
            rates: true,
            contracts: true,
            commercialEvidence: true,
            hotelInquiries: true,
            cashTransactions: true,
            expenses: true,
            documents: true,
            massArrangements: true,
            contacts: true,
            payables: true,
            services: true,
          },
        },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: 11,
    });

    const truncated = candidates.length > 10;

    return reply({
      supplierName,
      candidates: candidates.slice(0, 10).map(({
        taxNumber,
        address,
        postalCode,
        website,
        email,
        phone,
        paymentTerms,
        cancellationTerms,
        _count,
        ...identity
      }) => ({
        ...identity,
        completeness: {
          legalName: Boolean(identity.legalName?.trim()),
          taxNumber: Boolean(taxNumber?.trim()),
          address: Boolean(address?.trim()),
          postalCode: Boolean(postalCode?.trim()),
          city: Boolean(identity.city?.trim()),
          country: Boolean(identity.country?.trim()),
          website: Boolean(website?.trim()),
          email: Boolean(email?.trim()),
          phone: Boolean(phone?.trim()),
          paymentTerms: Boolean(paymentTerms?.trim()),
          cancellationTerms: Boolean(cancellationTerms?.trim()),
        },
        registeredRateCount: _count.rates,
        registeredContractCount: _count.contracts,
        commercialEvidenceCount: _count.commercialEvidence,
        linkedRecordCounts: {
          hotelInquiries: _count.hotelInquiries,
          cashTransactions: _count.cashTransactions,
          expenses: _count.expenses,
          documents: _count.documents,
          massArrangements: _count.massArrangements,
          contacts: _count.contacts,
          payables: _count.payables,
          services: _count.services,
        },
      })),
      truncated,
      matchStatus:
        candidates.length === 0
          ? "NO_MATCH"
          : candidates.length === 1
            ? "SINGLE_CANDIDATE"
            : "MULTIPLE_CANDIDATES",
      searchScope: "EXACT_COMMERCIAL_OR_LEGAL_NAME",
      identityVerified: false,
      automaticAction: false,
    });
  } catch (error) {
    console.error(
      "SUPPLIER_CRM_SEARCH_ERROR",
      error instanceof Error ? error.name : "Unknown",
    );

    return reply({
      error: "Supplier CRM search could not be completed.",
    }, 500);
  }
}
