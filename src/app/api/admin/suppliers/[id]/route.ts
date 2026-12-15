import { NextResponse } from "next/server";
import { SupplierStatus, SupplierType } from "@prisma/client";

import { db } from "@/lib/db";
import { isReferencedBySavedQuotation } from "@/lib/suppliers/quoteReferences";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

type Context = { params: Promise<{ id: string }> };

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function errorCode(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error
    ? error.code
    : null;
}

export async function PATCH(request: Request, context: Context) {
  const denied = await requireAdminApiAccess();

  if (denied) return denied;

  try {
    const { id } = await context.params;

    const body: unknown = await request.json().catch(() => null);

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return NextResponse.json(
        { error: "Invalid supplier information." },
        { status: 400 },
      );
    }

    const values = body as Record<string, unknown>;

    // Hotel Group affiliation may only be changed through
    // the separately approved and audited Hotel Group API.
    if ("hotelGroupId" in values) {
      return NextResponse.json(
        { error: "Hotel Group affiliation must be changed through the approved Hotel Group workflow." },
        { status: 400 },
      );
    }

    const name = text(values.name);
    const type = text(values.type);

    if (
      !name ||
      !type ||
      !Object.values(SupplierType).includes(type as SupplierType)
    ) {
      return NextResponse.json(
        { error: "Supplier name and a valid supplier type are required." },
        { status: 400 },
      );
    }

    const existing = await db.supplier.findUnique({
      where: { id },
      select: {
        id: true,
        hotelGroupId: true,
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Supplier not found." },
        { status: 404 },
      );
    }

    if (
      existing.hotelGroupId &&
      type !== SupplierType.HOTEL
    ) {
      return NextResponse.json(
        {
          error: "This hotel belongs to a Hotel Group. Remove its affiliation through the approved audited workflow before changing its supplier type.",
        },
        { status: 409 },
      );
    }

    const status =
      typeof values.status === "string" &&
      Object.values(SupplierStatus).includes(values.status as SupplierStatus)
        ? values.status as SupplierStatus
        : SupplierStatus.ACTIVE;

    const rating =
      typeof values.rating === "number" &&
      Number.isFinite(values.rating)
        ? Math.min(5, Math.max(1, Math.round(values.rating)))
        : null;

    // Atomic safeguard: if an affiliation is added concurrently,
    // a change to a non-HOTEL supplier type cannot overwrite it.
    const where = type === SupplierType.HOTEL
      ? { id }
      : { id, hotelGroupId: null };

    const supplier = await db.supplier.update({
      where,
      data: {
        name,
        legalName: text(values.legalName),
        code: text(values.code),
        type: type as SupplierType,
        status,
        country: text(values.country),
        city: text(values.city),
        address: text(values.address),
        postalCode: text(values.postalCode),
        website: text(values.website),
        email: text(values.email),
        phone: text(values.phone),
        emergencyPhone: text(values.emergencyPhone),
        defaultCurrency: text(values.defaultCurrency) || "EUR",
        taxNumber: text(values.taxNumber),
        paymentTerms: text(values.paymentTerms),
        cancellationTerms: text(values.cancellationTerms),
        preferred: Boolean(values.preferred),
        rating,
        notes: text(values.notes),
      },
    });

    return NextResponse.json(
      { success: true, supplier },
      { headers: { "Cache-Control": "private, no-store" } },
    );

  } catch (error) {
    const code = errorCode(error);

    if (code === "P2025") {
      return NextResponse.json(
        { error: "Supplier changed during the update. Refresh and try again." },
        { status: 409 },
      );
    }

    if (code === "P2002") {
      return NextResponse.json(
        { error: "Supplier code already exists." },
        { status: 409 },
      );
    }

    console.error(
      "UPDATE_SUPPLIER_ERROR",
      error instanceof Error ? error.name : "UnknownError",
    );

    return NextResponse.json(
      { error: "Could not update supplier." },
      { status: 500 },
    );
  }
}

export async function DELETE(_request: Request, context: Context) {
  const denied = await requireAdminApiAccess();

  if (denied) return denied;

  try {
    const { id } = await context.params;

    const supplier = await db.supplier.findUnique({
      where: { id },
      select: {
        hotelGroupId: true,
        _count: {
          select: {
            contacts: true,
            services: true,
            rates: true,
            contracts: true,
            massArrangements: true,
          },
        },
      },
    });

    if (!supplier) {
      return NextResponse.json(
        { error: "Supplier not found." },
        { status: 404 },
      );
    }

    if (supplier.hotelGroupId) {
      return NextResponse.json(
        {
          error: "This hotel belongs to a Hotel Group. Remove its affiliation through the approved audited workflow before deleting the supplier.",
        },
        { status: 409 },
      );
    }

    const quoted = await isReferencedBySavedQuotation(id);

    if (quoted) {
      return NextResponse.json(
        {
          error: "Supplier appears in a saved quotation. Mark it INACTIVE instead to preserve quote history.",
        },
        { status: 409 },
      );
    }

    const payables = await db.supplierPayable.count({
      where: { supplierId: id },
    });

    const linked =
      Object.values(supplier._count).reduce(
        (total, value) => total + value,
        0,
      ) + payables;

    if (linked > 0) {
      return NextResponse.json(
        {
          error: "Supplier has linked records. Mark it INACTIVE instead to preserve history.",
        },
        { status: 409 },
      );
    }

    // Recheck affiliation atomically at deletion time.
    await db.supplier.delete({
      where: {
        id,
        hotelGroupId: null,
      },
    });

    return NextResponse.json(
      { success: true },
      { headers: { "Cache-Control": "private, no-store" } },
    );

  } catch (error) {
    if (errorCode(error) === "P2025") {
      return NextResponse.json(
        {
          error: "Supplier changed or acquired a Hotel Group affiliation. Refresh before retrying.",
        },
        { status: 409 },
      );
    }

    console.error(
      "SUPPLIER_DELETE_PROTECTED",
      error instanceof Error ? error.name : "UnknownError",
    );

    return NextResponse.json(
      { error: "Supplier deletion was not completed." },
      { status: 409 },
    );
  }
}