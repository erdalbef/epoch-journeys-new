import path from "node:path";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { authOptions } from "@/lib/authOptions";
import { parseBankMovements, parseNumber } from "@/lib/accounting/parseBankMovements";
import { db } from "@/lib/db";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { deleteFinanceFile, saveFinanceFile } from "@/lib/storage/finansFileStorage";

export const runtime = "nodejs";

const movementFileTypes: Record<string, string> = {
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".csv": "text/csv",
};
const MAX_FILE_BYTES = 4 * 1024 * 1024;

function fail(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

class ImportConflict extends Error {}

export async function POST(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return fail("Authentication required.", 401);
  const uploadedById = session.user.id;

  let storedPath: string | undefined;
  try {
    if (!(await isRequestWithinLimit(request, MAX_FILE_BYTES + 16 * 1024))) {
      return fail("The movements file must be 4 MB or smaller.", 413);
    }
    const form = await request.formData();
    const field = (name: string) => String(form.get(name) ?? "").trim();
    const monthlyImport = form.has("accountingYear") || form.has("accountingMonth");
    const bankAccountId = field("bankAccountId");
    const statementDateText = field("statementDate");
    const statementDate = new Date(`${statementDateText}T23:59:59.999Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(statementDateText) || !Number.isFinite(statementDate.getTime()) ||
      statementDate.toISOString().slice(0, 10) !== statementDateText) {
      return fail("Enter a valid statement date.");
    }
    const year = statementDate.getUTCFullYear();
    const month = statementDate.getUTCMonth() + 1;
    if (monthlyImport && (year !== Number(field("accountingYear")) || month !== Number(field("accountingMonth")))) {
      return fail("The statement date must be in the selected accounting month.");
    }
    if (!bankAccountId) return fail("Select a bank account.");

    const file = form.get("file");
    if (!(file instanceof File) || !file.size) return fail("Select an Excel or CSV movements file.");
    if (file.size > MAX_FILE_BYTES) return fail("The movements file must be 4 MB or smaller.", 413);
    const extension = path.extname(file.name).toLowerCase();
    if (!Object.hasOwn(movementFileTypes, extension)) return fail("Select an .xls, .xlsx or .csv movements file.");
    const fileType = movementFileTypes[extension];

    const account = await db.bankAccount.findUnique({
      where: { id: bankAccountId },
      select: { currency: true, isActive: true },
    });
    if (!account?.isActive) return fail("Selected bank account is not available.");
    const currency = field("currency").toUpperCase() || "EUR";
    if (account.currency !== currency || (monthlyImport && currency !== "EUR")) {
      return fail("Statement currency must match the bank account currency. Monthly Accounting uses EUR accounts.");
    }

    const opening = field("openingBalance");
    const closing = field("closingBalance");
    const openingBalance = parseNumber(opening);
    const closingBalance = parseNumber(closing);
    if ((opening && openingBalance === null) || (closing && closingBalance === null)) {
      return fail("Enter valid opening and closing balances.");
    }

    let lines;
    try {
      lines = parseBankMovements(Buffer.from(await file.arrayBuffer()), extension, currency, statementDate);
    } catch (error) {
      return fail(error instanceof Error ? error.message : "The movements could not be read.");
    }

    const safeBase = path.basename(file.name, path.extname(file.name))
      .replace(/\s+/g, "-").replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 120);
    const storedFile = await saveFinanceFile({
      file: new File([file], file.name, { type: fileType }),
      year, month, safeFileName: `${safeBase || "bank-movements"}${extension}`,
    });
    storedPath = storedFile.storagePath;

    const statement = await db.$transaction(async (tx) => {
      const matchKey = `bank-movements:${bankAccountId}:${year}:${month}`;
      const lock = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${matchKey})) AS locked`;
      if (!lock[0]?.locked) throw new ImportConflict("An import for this account and month is running. Try again after it finishes.");
      const period = await tx.accountingPeriod.upsert({
        where: { year_month: { year, month } },
        update: {},
        create: { year, month },
        select: { id: true, status: true },
      });
      if (period.status === "CLOSED") throw new ImportConflict("This accounting period is closed. Reopen it before importing movements.");

      const repeated = await tx.bankStatement.findFirst({
        where: {
          bankAccountId,
          lines: { some: {} },
          ...(monthlyImport
            ? { accountingPeriodId: period.id }
            : {
              statementDate: {
                gte: new Date(`${statementDateText}T00:00:00.000Z`),
                lte: statementDate,
              },
            }),
        },
        select: { id: true },
      });
      if (repeated) throw new ImportConflict("Movements already exist for this account and period. Open the existing import to review its transactions.");

      const created = await tx.bankStatement.create({
        data: {
          bankAccountId,
          uploadedById,
          accountingPeriodId: period.id,
          fileName: storedFile.storagePath,
          fileType,
          statementDate,
          openingBalance,
          closingBalance,
          currency,
          notes: field("notes") || null,
        },
        select: { id: true },
      });
      for (let offset = 0; offset < lines.length; offset += 1_000) {
        await tx.bankStatementLine.createMany({
          data: lines.slice(offset, offset + 1_000).map((line) => ({ bankStatementId: created.id, ...line })),
        });
      }
      return created;
    }, { timeout: 30_000 });

    storedPath = undefined;
    return NextResponse.json({
      success: true,
      statement: { id: statement.id, importedLines: lines.length },
    }, { status: 201 });
  } catch (error) {
    if (storedPath) {
      // A database connection can fail after a commit. Keep the file if the commit cannot be verified.
      try {
        const saved = await db.bankStatement.findFirst({ where: { fileName: storedPath }, select: { id: true } });
        if (!saved) await deleteFinanceFile(storedPath);
      } catch (cleanupError) {
        console.error("BANK_MOVEMENTS_CLEANUP_FAILED", cleanupError instanceof Error ? cleanupError.name : "Unknown");
      }
    }
    if (error instanceof ImportConflict) return fail(error.message, 409);
    console.error("IMPORT_BANK_MOVEMENTS_FAILED", error instanceof Error ? error.name : "Unknown");
    return fail("Could not import the movements. Check for an existing import before retrying.", 500);
  }
}
