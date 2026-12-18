import { createHash } from "node:crypto";
import path from "node:path";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedFinanceReviewRequest } from "@/lib/security/financeReviewTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { readOfficeArchive } from "@/lib/documents/readOfficeDocument";
import { BANK_PREVIEW_FILE_BYTES, BANK_PREVIEW_MAX_EXISTING, BANK_PREVIEW_MAX_STATEMENTS, parsePreviewBalance, parsePreviewMonth, parsePreviewMovementFile, summarizeBankMovementPreview } from "@/lib/accounting/previewBankMovementImport";

export const runtime = "nodejs";
export const maxDuration = 45;
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers });

export async function POST(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;
  if (!isTrustedFinanceReviewRequest(request)) return fail("Invalid request origin.", 403);
  if (!(await isRequestWithinLimit(request, BANK_PREVIEW_FILE_BYTES + 16384))) return fail("Movement file exceeds the 4 MiB limit.", 413);
  let accountId: string, month: string, openingCents: number | null, closingCents: number | null, monthDates: ReturnType<typeof parsePreviewMonth>;
  let file: File, expectedHash: string, buffer: Buffer, extension: string;
  try {
    const form = await request.formData();
    const allowed = ["accountId", "month", "openingBalance", "closingBalance", "sha256", "file"];
    if (Array.from(form.keys()).some(key => !allowed.includes(key)) || allowed.some(key => form.getAll(key).length !== 1)) return fail("Select one movement file and one accounting month.");
    const field = (key: string) => {
      const value = form.get(key);
      if (typeof value !== "string" || value.length > 150) throw new Error("Invalid preview input.");
      return value.trim();
    };
    accountId = field("accountId"); month = field("month"); monthDates = parsePreviewMonth(month);
    openingCents = parsePreviewBalance(field("openingBalance")); closingCents = parsePreviewBalance(field("closingBalance"));
    expectedHash = field("sha256");
    if (!accountId || !/^[a-f0-9]{64}$/.test(expectedHash)) return fail("Select an account and an inspected ZIP entry.");
    const uploaded = form.get("file");
    if (!(uploaded instanceof File) || uploaded.size < 1 || uploaded.size > BANK_PREVIEW_FILE_BYTES) return fail("Select a nonempty movement file of at most 4 MiB.");
    file = uploaded;
    if (file.name.length > 255 || /[\x00-\x1f\x7f\\/:]/.test(file.name)) return fail("Invalid movement filename.");
    extension = path.extname(file.name).toLowerCase();
    if (![".csv", ".xls", ".xlsx"].includes(extension)) return fail("Select a CSV, XLS or XLSX movement file.");
    buffer = Buffer.from(await file.arrayBuffer());
    if (createHash("sha256").update(buffer).digest("hex") !== expectedHash) return fail("Movement file fingerprint differs. Inspect the ZIP again.");
  } catch (error) { return fail(error instanceof Error && /Choose a valid accounting month|Enter a balance|Balance exceeds|Invalid preview input/.test(error.message) ? error.message : "Invalid movement preview request."); }

  try {
    const account = await db.bankAccount.findUnique({ where: { id: accountId }, select: { id: true, currency: true, isActive: true } });
    if (!account?.isActive) return fail("Selected bank account is not available.", 404);
    if (account.currency !== "EUR") return fail("Controlled bank ZIP review currently supports EUR accounts only.");
    let lines;
    try {
      if (extension === ".xlsx") {
        const archive = await readOfficeArchive(buffer);
        if (!archive.names.has("xl/workbook.xml")) return fail("A valid XLSX workbook is required.");
      } else if (extension === ".xls" && buffer.subarray(0, 8).toString("hex") !== "d0cf11e0a1b11ae1") return fail("A valid XLS workbook is required.");
      else if (extension === ".csv") {
        // Strict UTF-8 text only; binary or embedded NUL data is not a CSV.
        const decoded = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
        if (decoded.includes("\0")) return fail("CSV must be UTF-8 text.");
      }
      lines = parsePreviewMovementFile(buffer, extension, account.currency, month);
    } catch (err) {
      // Parsing errors may include file contents. Keep the response bounded and do not log raw data.
      return fail("Movement file could not be read safely. Use a single-month CSV or Excel file with unambiguous date, debit/credit and reference columns.");
    }
    const { start, end, year, monthNumber } = monthDates;
    // Exact reference review across the selected account, not just a filename or the chosen month.
    const [existing, statements, period] = await Promise.all([
      db.bankStatementLine.findMany({
        where: { bankStatement: { bankAccountId: accountId } },
        select: { reference: true, transactionDate: true, valueDate: true, direction: true, amount: true, currency: true },
        take: BANK_PREVIEW_MAX_EXISTING + 1,
      }),
      db.bankStatement.findMany({
        where: { bankAccountId: accountId, OR: [
          { statementDate: { gte: start, lt: end } },
          { accountingPeriod: { is: { year, month: monthNumber } } },
          { lines: { some: { transactionDate: { gte: start, lt: end } } } },
        ] },
        select: { id: true, status: true, _count: { select: { lines: true } } },
        take: BANK_PREVIEW_MAX_STATEMENTS + 1,
      }),
      db.accountingPeriod.findUnique({ where: { year_month: { year, month: monthNumber } }, select: { status: true } }),
    ]);
    const result = summarizeBankMovementPreview({ lines, existing, statements, month, openingCents, closingCents, periodStatus: period?.status ?? null });
    return NextResponse.json({ accountId, month, sha256: expectedHash, ...result }, { headers });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Existing records exceed")) return fail(error.message, 409);
    console.error("BANK_ZIP_PREVIEW_FAILED", error instanceof Error ? error.name : "Unknown");
    return fail("Bank movement preview is temporarily unavailable.", 503);
  }
}
