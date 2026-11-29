import { SupplierServiceType, SupplierType } from "@prisma/client";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { z } from "zod";

import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";

const supplierTypeForService = {
  ACCOMMODATION: "HOTEL",
  TRANSPORT: "TRANSPORT",
  GUIDE: "GUIDE",
  TOUR_MANAGER: "TOUR_MANAGER",
  MEAL: "RESTAURANT",
  MASS_ARRANGEMENT: "CHURCH_SHRINE",
  CHURCH_RESERVATION: "CHURCH_SHRINE",
  ENTRANCE: "ATTRACTION",
  TICKET: "TICKET_PROVIDER",
  FLIGHT: "AIRLINE",
  CRUISE: "CRUISE",
  FERRY: "FERRY",
  RAIL: "RAIL",
  INSURANCE: "INSURANCE",
  DMC_SERVICE: "DMC",
  OTHER: "OTHER",
} satisfies Record<SupplierServiceType, SupplierType>;

const registration = z.object({
  approved: z.literal(true),
  supplierName: z.string().trim().min(1).max(200),
  serviceName: z.string().trim().min(1).max(150),
  serviceType: z.enum(SupplierServiceType),
  currency: z.string().trim().regex(/^[A-Z]{3}$/),
}).strict();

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
  const adminId = session.user.id;

  if (!(await isRequestWithinLimit(request, 4096))) {
    return NextResponse.json({ error: "Supplier registration request is too large." }, { status: 413 });
  }
  const parsed = registration.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Approve a supplier name, service, category and currency before saving." }, { status: 400 });
  }
  const { supplierName, serviceName, serviceType, currency } = parsed.data;

  try {
    const result = await db.$transaction(async (tx) => {
      const matchKey = `invoice-supplier:${supplierName.toLowerCase()}`;
      const locks = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${matchKey})) AS locked`;
      if (!locks[0]?.locked) return { status: "BUSY" } as const;

      const existing = await tx.supplier.findFirst({
        where: {
          OR: [
            { name: { equals: supplierName, mode: "insensitive" } },
            { legalName: { equals: supplierName, mode: "insensitive" } },
          ],
        },
        select: { id: true },
      });
      if (existing) return { status: "EXISTS" } as const;

      const notes = `Registered from a reviewed supplier invoice by Admin ${adminId} on ${new Date().toISOString()}.`;
      const supplier = await tx.supplier.create({
        data: {
          name: supplierName,
          legalName: supplierName,
          type: supplierTypeForService[serviceType],
          status: "ACTIVE",
          defaultCurrency: currency,
          notes,
          services: { create: { name: serviceName, type: serviceType, notes } },
        },
        select: {
          id: true,
          name: true,
          legalName: true,
          preferred: true,
          country: true,
          city: true,
          defaultCurrency: true,
          services: {
            select: { id: true, name: true, type: true, country: true, city: true, description: true, notes: true },
          },
        },
      });
      return { status: "CREATED", supplier } as const;
    });

    if (result.status === "BUSY") {
      return NextResponse.json({ error: "This supplier is being registered. Try again after it finishes." }, { status: 409 });
    }
    if (result.status === "EXISTS") {
      return NextResponse.json({
        error: "This supplier already exists in Supplier CRM. Refresh the supplier choices or review its CRM record.",
        supplierExists: true,
      }, { status: 409 });
    }
    return NextResponse.json({ supplier: result.supplier }, { status: 201 });
  } catch (error) {
    console.error("INVOICE_SUPPLIER_REGISTRATION_FAILED", error instanceof Error ? error.name : "Unknown");
    return NextResponse.json({ error: "Could not create the supplier and service." }, { status: 500 });
  }
}
