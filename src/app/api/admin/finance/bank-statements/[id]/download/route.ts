import { NextResponse } from "next/server";

import { bankStatementFileName } from "@/lib/accounting/bankStatementFileName";
import { readBankStatementOriginal } from "@/lib/accounting/readBankStatementOriginal";
import { db } from "@/lib/db";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;
  const { id } = await params;
  const statement = await db.bankStatement.findUnique({
    where: { id },
    select: {
      fileName: true,
      statementDate: true,
      accountingPeriod: { select: { year: true, month: true } },
    },
  });
  if (!statement?.fileName) return NextResponse.json({ error: "No original file was recorded." }, { status: 404 });

  const year = statement.accountingPeriod?.year ?? statement.statementDate.getUTCFullYear();
  const month = statement.accountingPeriod?.month ?? statement.statementDate.getUTCMonth() + 1;
  try {
    const bytes = await readBankStatementOriginal(statement.fileName, id, year, month);
    if (!bytes) return NextResponse.json({ error: "The original file could not be found." }, { status: 404 });

    const fileName = bankStatementFileName(statement.fileName) || "bank-document";
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName).replace(/'/g, "%27")}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "The original file could not be retrieved." }, { status: 502 });
  }
}
