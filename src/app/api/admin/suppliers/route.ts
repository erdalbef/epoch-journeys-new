import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { Role, SupplierStatus, SupplierType } from "@prisma/client";

import { authOptions } from "@/lib/authOptions";
import { conflicts } from "@/lib/epoch-ai/supplierRegistrationServer";
import { keyOf } from "@/lib/epoch-ai/supplierRegistration";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { db } from "@/lib/db";

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export async function POST(request: Request) {
  try {
    const denied = await requireAdminApiAccess();
    if (denied) return denied;
    if (request.headers.get("origin") !== new URL(request.url).origin) {
      return NextResponse.json({error:"Same origin required."}, {status:403});
    }
    if (!await isRequestWithinLimit(request, 131072)) {
      return NextResponse.json({error:"Supplier details are too large."}, {status:413});
    }
    const session = await getServerSession(authOptions);
    if (!session?.user?.id || session.user.role !== Role.ADMIN) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const body = (await request.json()) as Record<string, unknown>;
    const name = text(body.name);
    const type = text(body.type);

    if (!name || !keyOf(name) || !type || !Object.values(SupplierType).includes(type as SupplierType)) {
      return NextResponse.json(
        { error: "Supplier name and a valid supplier type are required." },
        { status: 400 },
      );
    }

    const status =
      typeof body.status === "string" &&
      Object.values(SupplierStatus).includes(body.status as SupplierStatus)
        ? (body.status as SupplierStatus)
        : SupplierStatus.INACTIVE;

    const rating =
      typeof body.rating === "number" && Number.isFinite(body.rating)
        ? Math.min(5, Math.max(1, Math.round(body.rating)))
        : null;

    const data = {
        name,
        legalName: text(body.legalName),
        code: text(body.code),
        type: type as SupplierType,
        status,
        country: text(body.country),
        city: text(body.city),
        address: text(body.address),
        postalCode: text(body.postalCode),
        website: text(body.website),
        email: text(body.email),
        phone: text(body.phone),
        emergencyPhone: text(body.emergencyPhone),
        defaultCurrency: text(body.defaultCurrency) || "EUR",
        taxNumber: text(body.taxNumber),
        paymentTerms: text(body.paymentTerms),
        cancellationTerms: text(body.cancellationTerms),
        preferred: Boolean(body.preferred),
        rating,
        notes: text(body.notes),
    };
    const actorId=session.user.id;
    const result = await db.$transaction(async tx => {
      const matches = await conflicts(tx, data);
      if (matches.length) return { matches };
      return { supplier: await tx.supplier.create({data:{...data,
        registration:{create:{actor:{connect:{id:actorId}},source:"FULL_FORM",
          snapshot:{name:data.name,type:data.type,status:data.status,city:data.city,country:data.country}}},
      }}) };
    }, {isolationLevel:"Serializable"});
    if (result.matches) {
      return NextResponse.json({
        error:"Possible duplicate. Check the existing supplier or clarify the location.",
        matches:result.matches,
      }, {status:409});
    }
    return NextResponse.json({ success: true, supplier:result.supplier }, { status: 201 });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code==="P2034") {
      return NextResponse.json({error:"CRM changed. Search again before saving."},{status:409});
    }
    console.error("CREATE_SUPPLIER_ERROR");
    return NextResponse.json(
      { error: "Could not create supplier. Check that the supplier code is unique." },
      { status: 500 },
    );
  }
}
