import {
  SupplierContractStatus,
} from "@prisma/client";
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";

type Context = {
  params: Promise<{
    id: string;
  }>;
};

function text(
  value: unknown,
): string | null {
  return typeof value === "string" &&
    value.trim()
    ? value.trim()
    : null;
}

function optionalDate(
  value: unknown,
): Date | null {
  const parsedText =
    text(value);

  if (!parsedText) {
    return null;
  }

  const parsed =
    new Date(
      `${parsedText}T00:00:00`,
    );

  return Number.isNaN(
    parsed.getTime(),
  )
    ? null
    : parsed;
}

function optionalNumber(
  value: unknown,
): number | null {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  const parsed =
    Number(value);

  return Number.isFinite(
    parsed,
  )
    ? parsed
    : null;
}

function optionalInteger(
  value: unknown,
): number | null {
  const parsed =
    optionalNumber(
      value,
    );

  if (
    parsed === null ||
    !Number.isInteger(
      parsed,
    )
  ) {
    return null;
  }

  return parsed;
}

function optionalNonNegativeInteger(
  value: unknown,
): number | null {
  const parsed =
    optionalInteger(
      value,
    );

  if (
    parsed === null ||
    parsed < 0
  ) {
    return null;
  }

  return parsed;
}

function optionalNonNegativeNumber(
  value: unknown,
): number | null {
  const parsed =
    optionalNumber(
      value,
    );

  if (
    parsed === null ||
    parsed < 0
  ) {
    return null;
  }

  return parsed;
}

function optionalBoolean(
  value: unknown,
): boolean | null {
  if (
    typeof value ===
    "boolean"
  ) {
    return value;
  }

  if (
    value === "true"
  ) {
    return true;
  }

  if (
    value === "false"
  ) {
    return false;
  }

  return null;
}

export async function POST(
  request: Request,
  context: Context,
) {
  try {
    const denied = await requireAdminApiAccess();
    if (denied) return denied;
    if (request.headers.get("sec-fetch-site") === "cross-site" ||
        !isTrustedEpochAiOrigin(request.headers.get("origin"), process.env.NODE_ENV, process.env.EPOCH_ALLOWED_ORIGINS)) {
      return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
    }
    if (!(await isRequestWithinLimit(request, 64 * 1024))) {
      return NextResponse.json({ error: "Contract request is too large." }, { status: 413 });
    }

    const {
      id: supplierId,
    } =
      await context.params;

    const supplier =
      await db.supplier.findUnique(
        {
          where: {
            id:
              supplierId,
          },

          select: {
            id:
              true,

            defaultCurrency:
              true,
          },
        },
      );

    if (!supplier) {
      return NextResponse.json(
        {
          error:
            "Supplier not found.",
        },
        {
          status: 404,
        },
      );
    }

    const raw: unknown = await request.json().catch(() => null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return NextResponse.json({ error: "Invalid contract request." }, { status: 400 });
    }
    const body = raw as Record<string, unknown>;
    // This endpoint supports metadata-only contracts. File evidence must come
    // from the authenticated upload endpoint, not browser-supplied locations.
    if (["documentUrl", "originalFileName", "storedFileName", "mimeType", "fileSize"]
      .some(key => body[key] !== undefined && body[key] !== null)) {
      return NextResponse.json({ error: "Use the supplier contract file upload to attach documents." }, { status: 400 });
    }

    const title =
      text(
        body.title,
      );

    if (!title) {
      return NextResponse.json(
        {
          error:
            "Contract title is required.",
        },
        {
          status: 400,
        },
      );
    }

    const rawStatus =
      text(
        body.status,
      );

    const status =
      rawStatus &&
      Object.values(
        SupplierContractStatus,
      ).includes(
        rawStatus as SupplierContractStatus,
      )
        ? (rawStatus as SupplierContractStatus)
        : SupplierContractStatus.ACTIVE;

    const validFrom =
      optionalDate(
        body.validFrom,
      );

    const validTo =
      optionalDate(
        body.validTo,
      );

    if (
      validFrom &&
      validTo &&
      validTo <
        validFrom
    ) {
      return NextResponse.json(
        {
          error:
            "Valid To cannot be earlier than Valid From.",
        },
        {
          status: 400,
        },
      );
    }

    const depositPercent =
      optionalNonNegativeNumber(
        body.depositPercent,
      );

    if (
      depositPercent !==
        null &&
      depositPercent >
        100
    ) {
      return NextResponse.json(
        {
          error:
            "Deposit percentage cannot exceed 100%.",
        },
        {
          status: 400,
        },
      );
    }

    const previousVersionId =
      text(
        body.previousVersionId,
      );

    let version =
      optionalNonNegativeInteger(
        body.version,
      ) ??
      1;

    if (
      previousVersionId
    ) {
      const previous =
        await db.supplierContract.findFirst(
          {
            where: {
              id:
                previousVersionId,

              supplierId,
            },

            select: {
              id:
                true,

              version:
                true,

              status:
                true,
            },
          },
        );

      if (!previous) {
        return NextResponse.json(
          {
            error:
              "Previous contract version was not found for this supplier.",
          },
          {
            status: 400,
          },
        );
      }

      version =
        Math.max(
          previous.version +
            1,
          version,
        );
    }

    const contract =
      await db.$transaction(
        async (
          tx,
        ) => {
          const created =
            await tx.supplierContract.create(
              {
                data: {
                  supplierId,

                  title,

                  reference:
                    text(
                      body.reference,
                    ),

                  status,

                  validFrom,

                  validTo,

                  signedDate:
                    optionalDate(
                      body.signedDate,
                    ),

                  renewalNoticeDate:
                    optionalDate(
                      body.renewalNoticeDate,
                    ),

                  lastReviewedAt:
                    optionalDate(
                      body.lastReviewedAt,
                    ),

                  expiryWarningDays:
                    optionalNonNegativeInteger(
                      body.expiryWarningDays,
                    ) ??
                    30,

                  version,

                  previousVersionId,

                  currency:
                    (
                      text(
                        body.currency,
                      ) ||
                      supplier.defaultCurrency ||
                      "EUR"
                    ).toUpperCase(),

                  paymentTerms:
                    text(
                      body.paymentTerms,
                    ),

                  cancellationTerms:
                    text(
                      body.cancellationTerms,
                    ),

                  depositRequired:
                    optionalBoolean(
                      body.depositRequired,
                    ),

                  depositPercent,

                  depositAmount:
                    optionalNonNegativeNumber(
                      body.depositAmount,
                    ),

                  depositDueDaysBeforeArrival:
                    optionalNonNegativeInteger(
                      body.depositDueDaysBeforeArrival,
                    ),

                  balanceDueDaysBeforeArrival:
                    optionalNonNegativeInteger(
                      body.balanceDueDaysBeforeArrival,
                    ),

                  documentUrl: null,
                  originalFileName: null,
                  storedFileName: null,
                  mimeType: null,
                  fileSize: null,

                  notes:
                    text(
                      body.notes,
                    ),
                },
              },
            );

          if (
            previousVersionId
          ) {
            await tx.supplierContract.update(
              {
                where: {
                  id:
                    previousVersionId,
                },

                data: {
                  status:
                    SupplierContractStatus.REPLACED,

                  replacedAt:
                    new Date(),
                },
              },
            );
          }

          return created;
        },
      );

    return NextResponse.json(
      {
        success:
          true,

        contract: {
          ...contract,

          depositPercent:
            contract.depositPercent ===
            null
              ? null
              : Number(
                  contract.depositPercent,
                ),

          depositAmount:
            contract.depositAmount ===
            null
              ? null
              : Number(
                  contract.depositAmount,
                ),
        },
      },
      {
        status: 201,
      },
    );
  } catch (error) {
    console.error(
      "SUPPLIER_CONTRACT_CREATE_ERROR",
      error instanceof Error ? error.name : "UnknownError",
    );

    return NextResponse.json(
      {
        error:
          "Could not save supplier contract.",
      },
      {
        status: 500,
      },
    );
  }
}