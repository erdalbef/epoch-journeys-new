import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import {
  AccountingCategory,
  FinanceDocumentType,
} from "@prisma/client";
import path from "path";

import { db } from "@/lib/db";
import {
  findLegacyAccountingOriginal, findRecordedAccountingUpload, fingerprintTag, hashFinanceOriginal, invoiceReference,
  type ExistingAccountingUpload,
} from "@/lib/accounting/accountingUploadDuplicate";
import { findRelatedAccountingSource } from "@/lib/epoch-ai/finance/prepareAccountingDocument";
import { isTrustedEpochAiOrigin } from "@/lib/epoch-ai/trustedOrigin";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { authOptions } from "@/lib/authOptions";
import {
  deleteFinanceFile,
  saveFinanceFile,
} from "@/lib/storage/finansFileStorage";

export const runtime = "nodejs";

const MAX_FILE_SIZE =
  15 * 1024 * 1024;

const ALLOWED_EXTENSIONS =
  new Set([
    ".pdf",
    ".csv",
    ".xls",
    ".xlsx",
    ".doc",
    ".docx",
    ".jpg",
    ".jpeg",
    ".png",
  ]);

const ALLOWED_MIME_TYPES =
  new Set([
    "application/pdf",
    "text/csv",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "image/jpeg",
    "image/png",
  ]);

function optionalString(
  value: FormDataEntryValue | null
): string | null {
  if (
    typeof value !== "string"
  ) {
    return null;
  }

  const trimmed =
    value.trim();

  return trimmed || null;
}

function isAccountingCategory(
  value: string
): value is AccountingCategory {
  return Object.values(
    AccountingCategory
  ).includes(
    value as AccountingCategory
  );
}

function isFinanceDocumentType(
  value: string
): value is FinanceDocumentType {
  return Object.values(
    FinanceDocumentType
  ).includes(
    value as FinanceDocumentType
  );
}

function sanitizeFileName(
  fileName: string
) {
  const extension =
    path.extname(fileName);

  const baseName =
    path.basename(
      fileName,
      extension
    );

  const safeBase =
    baseName
      .normalize("NFKD")
      .replace(/\s+/g, "-")
      .replace(
        /[^a-zA-Z0-9._-]/g,
        ""
      )
      .replace(/-+/g, "-")
      .slice(0, 120);

  const safeExtension =
    extension
      .toLowerCase()
      .replace(
        /[^a-z0-9.]/g,
        ""
      );

  return `${
    safeBase || "document"
  }${safeExtension}`;
}

function getDueDate(
  year: number,
  month: number
) {
  const nextMonth =
    month === 12
      ? 1
      : month + 1;

  const nextYear =
    month === 12
      ? year + 1
      : year;

  return new Date(
    Date.UTC(
      nextYear,
      nextMonth - 1,
      5,
      12,
      0,
      0
    )
  );
}

function alreadyUploaded(duplicate: ExistingAccountingUpload) {
  return NextResponse.json({ ok: false, duplicate }, { status: 409, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(
  request: Request
) {
  let uploadedStoragePath:
    | string
    | null = null;

  try {
    const session =
      await getServerSession(
        authOptions
      );

    if (
      !session?.user?.id ||
      session.user.role !==
        "ADMIN"
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Unauthorized.",
        },
        {
          status: 401,
        }
      );
    }

    const formData = await request.formData();
    const assisted = formData.get("epochAiApproval") === "ADD_ACCOUNTING_DOCUMENT";
    if (assisted) {
      const denied = await requireAdminApiAccess();
      if (denied) return denied;
      if (!isTrustedEpochAiOrigin(request.headers.get("origin"), {
        nextAuthUrl: process.env.NEXTAUTH_URL,
        publicAppUrl: process.env.NEXT_PUBLIC_APP_URL,
        allowedOrigin: process.env.EPOCH_AI_ALLOWED_ORIGIN,
      })) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
    }

    const year =
      Number(
        formData.get(
          "year"
        )
      );

    const month =
      Number(
        formData.get(
          "month"
        )
      );

    const categoryRaw =
      formData
        .get(
          "accountingCategory"
        )
        ?.toString() ??
      "";

    const typeRaw =
      formData
        .get(
          "type"
        )
        ?.toString() ??
      "";

    const title =
      optionalString(
        formData.get(
          "title"
        )
      );

    const fileEntry =
      formData.get(
        "file"
      );

    // ======================================================
    // PERIOD VALIDATION
    // ======================================================

    if (
      !Number.isInteger(year) ||
      year < 2000 ||
      year > 2100
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Invalid accounting year.",
        },
        {
          status: 400,
        }
      );
    }

    if (
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Invalid accounting month.",
        },
        {
          status: 400,
        }
      );
    }

    // ======================================================
    // CATEGORY
    // ======================================================

    if (
      !isAccountingCategory(
        categoryRaw
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Invalid accounting category.",
        },
        {
          status: 400,
        }
      );
    }

    // ======================================================
    // DOCUMENT TYPE
    // ======================================================

    if (
      !isFinanceDocumentType(
        typeRaw
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Invalid document type.",
        },
        {
          status: 400,
        }
      );
    }

    if (!title) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Document title is required.",
        },
        {
          status: 400,
        }
      );
    }

    // ======================================================
    // FILE VALIDATION
    // ======================================================

    if (
      !(fileEntry instanceof File)
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Please select a file.",
        },
        {
          status: 400,
        }
      );
    }

    if (
      fileEntry.size <=
      0
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "The selected file is empty.",
        },
        {
          status: 400,
        }
      );
    }

    if (
      fileEntry.size >
      MAX_FILE_SIZE
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Maximum file size is 15 MB.",
        },
        {
          status: 400,
        }
      );
    }

    const extension =
      path
        .extname(
          fileEntry.name
        )
        .toLowerCase();

    if (
      !ALLOWED_EXTENSIONS.has(
        extension
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Unsupported file extension.",
        },
        {
          status: 400,
        }
      );
    }

    if (
      fileEntry.type &&
      !ALLOWED_MIME_TYPES.has(
        fileEntry.type
      )
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Unsupported file type.",
        },
        {
          status: 400,
        }
      );
    }

    // ======================================================
    // OPTIONAL FIELDS
    // ======================================================

    const accountingSubcategory =
      optionalString(
        formData.get(
          "accountingSubcategory"
        )
      );

    const description =
      optionalString(
        formData.get(
          "description"
        )
      );

    const submittedReference = optionalString(formData.get("referenceNumber"));
    const referenceNumber = assisted ? invoiceReference(submittedReference) || null : submittedReference;

    const notes =
      optionalString(
        formData.get(
          "notes"
        )
      );

    const supplierId =
      optionalString(
        formData.get(
          "supplierId"
        )
      );

    const tourId =
      optionalString(
        formData.get(
          "tourId"
        )
      );

    const bookingId =
      optionalString(
        formData.get(
          "bookingId"
        )
      );

    const departureDateId =
      optionalString(
        formData.get(
          "departureDateId"
        )
      );

    const bankAccountId =
      optionalString(
        formData.get(
          "bankAccountId"
        )
      );

    // ======================================================
    // DOCUMENT DATE
    // ======================================================

    const documentDateRaw =
      optionalString(
        formData.get(
          "documentDate"
        )
      );

    let documentDate:
      | Date
      | null = null;

    if (
      documentDateRaw
    ) {
      documentDate =
        new Date(
          `${documentDateRaw}T12:00:00.000Z`
        );

      if (
        Number.isNaN(
          documentDate.getTime()
        )
      ) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "Invalid document date.",
          },
          {
            status: 400,
          }
        );
      }
    }

    if (assisted && fileEntry.size > 4 * 1024 * 1024) {
      return NextResponse.json({ error: "The assisted upload limit is 4 MB." }, { status: 413 });
    }

    const lookup = assisted ? {
      hash: hashFinanceOriginal(new Uint8Array(await fileEntry.arrayBuffer())),
      supplierId, referenceNumber, type: typeRaw, documentDate, fileName: fileEntry.name,
    } : null;
    if (lookup) {
      const [recorded, source] = await Promise.all([
        findRecordedAccountingUpload(lookup),
        findRelatedAccountingSource(lookup),
      ]);
      const duplicate = recorded ?? source?.attachment ?? await findLegacyAccountingOriginal(lookup.hash, fileEntry);
      if (duplicate) return alreadyUploaded(duplicate);
    }

    // ======================================================
    // ACCOUNTING PERIOD
    // ======================================================

    const period =
      await db.accountingPeriod.upsert({
        where: {
          year_month: {
            year,
            month,
          },
        },

        update: {},

        create: {
          year,
          month,

          dueDate:
            getDueDate(
              year,
              month
            ),
        },
      });

    if (
      period.status ===
      "CLOSED"
    ) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "This accounting period is closed. Reopen the period before uploading documents.",
        },
        {
          status: 409,
        }
      );
    }

    // ======================================================
    // SAVE FILE
    // ======================================================

    const savedFile =
      await saveFinanceFile({
        file:
          fileEntry,

        year,

        month,

        safeFileName:
          lookup ? `${fingerprintTag(lookup.hash)}${extension}` : sanitizeFileName(fileEntry.name),
      });

    uploadedStoragePath =
      savedFile.storagePath;

    // ======================================================
    // CREATE FINANCE DOCUMENT
    // ======================================================

    const data = {
      type: typeRaw,
      title,
      description,
      originalFileName: savedFile.originalFileName,
      storedFileName: savedFile.storedFileName,
      storagePath: savedFile.storagePath,
      mimeType: savedFile.mimeType,
      fileSize: savedFile.fileSize,
      documentDate,
      referenceNumber,
      notes,
      accountingPeriodId: period.id,
      accountingCategory: categoryRaw,
      accountingSubcategory,
      supplierId,
      tourId,
      bookingId,
      departureDateId,
      bankAccountId,
      uploadedById: session.user.id,
    };
    if (lookup) {
      // Serialize assisted writes so retries or simultaneous approvals see the same record.
      const result = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(819021, 1)`;
        const [currentPeriod] = await tx.$queryRaw<{ status: string }[]>`
          SELECT "status"::text AS status FROM "AccountingPeriod" WHERE "id" = ${period.id} FOR UPDATE
        `;
        const [recorded, source] = await Promise.all([
          findRecordedAccountingUpload(lookup, tx),
          findRelatedAccountingSource(lookup, tx),
        ]);
        const duplicate = recorded ?? source?.attachment;
        if (duplicate) return { duplicate };
        if (!currentPeriod || currentPeriod.status === "CLOSED") return { closed: true };
        const document = await tx.financeDocument.create({
          data: { ...data, supplierPayableId: source?.isPayable ? source.id : undefined,
            expenseId: source && !source.isPayable ? source.id : undefined },
          select: { id: true },
        });
        return { document };
      }, { timeout: 15_000 });
      if (!result.document) {
        await deleteFinanceFile(savedFile.storagePath).catch(() => {
          console.error("EPOCH_AI_ACCOUNTING_UNUSED_UPLOAD_CLEANUP");
        });
        uploadedStoragePath = null;
        if (result.duplicate) return alreadyUploaded(result.duplicate);
        return NextResponse.json({ error: "This accounting period is closed." }, { status: 409 });
      }
      uploadedStoragePath = null;
      console.info("EPOCH_AI_ACCOUNTING_DOCUMENT_APPROVED", { userId: session.user.id, documentId: result.document.id });
      const href = `/admin/accounting/${year}/${month}?${new URLSearchParams({ category: categoryRaw, uploaded: "1" })}`;
      return NextResponse.json({ ok: true, href, documentId: result.document.id }, {
        status: 201, headers: { "Cache-Control": "private, no-store" },
      });
    }

    await db.financeDocument.create({ data });

    /*
     * DB write succeeded.
     * The uploaded file now belongs
     * to FinanceDocument.
     */

    uploadedStoragePath =
      null;

    // ======================================================
    // RETURN TO ACCOUNTING MONTH
    // ======================================================

    const redirectUrl =
      new URL(
        `/admin/accounting/${year}/${month}`,
        request.url
      );

    redirectUrl.searchParams.set(
      "category",
      categoryRaw
    );

    redirectUrl.searchParams.set(
      "uploaded",
      "1"
    );

    return NextResponse.redirect(
      redirectUrl,
      303
    );
  } catch (error) {
    if (
      uploadedStoragePath
    ) {
      try {
        await deleteFinanceFile(
          uploadedStoragePath
        );
      } catch (
        cleanupError
      ) {
        console.error(
          "ACCOUNTING_DOCUMENT_FILE_CLEANUP_ERROR",
          cleanupError
        );
      }
    }

    console.error(
      "POST /api/admin/accounting/documents error:",
      error
    );

    return NextResponse.json(
      {
        ok: false,

        error:
          error instanceof Error
            ? error.message
            : "Unable to upload accounting document.",
      },
      {
        status: 500,
      }
    );
  }
}