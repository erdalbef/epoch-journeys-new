import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { z } from "zod";

import { reviewSavedDocuments } from "@/lib/accounting/reviewSavedDocuments";
import { accountingMonthDates } from "@/lib/accounting/statementPaymentMonth";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { isTrustedFinanceReviewRequest } from "@/lib/security/financeReviewTrustedOrigin";
import { summarizeFinancePeriod } from "@/lib/epoch-ai/finance/periodFinanceReview";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

export const runtime = "nodejs";
export const maxDuration = 60;

const privateHeaders = { "Cache-Control": "private, no-store" };
const periodInput = z.object({
  accountId: z.string().trim().min(1).max(150),
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  scope: z.enum(["year-to-date", "month"]),
}).strict();

export async function GET() {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;

  try {
    const accounts = await db.bankAccount.findMany({
      select: { id: true, name: true, currency: true },
      orderBy: [{ isActive: "desc" }, { name: "asc" }, { id: "asc" }],
    });
    return NextResponse.json({ accounts }, { headers: privateHeaders });
  } catch {
    return NextResponse.json({ error: "Bank accounts could not be loaded." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;

  if (!isTrustedFinanceReviewRequest(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403, headers: { "Cache-Control": "private, no-store" } });

  if (!(await isRequestWithinLimit(request, 8192))) return NextResponse.json({ error: "Review request is too large." }, { status: 413, headers: privateHeaders });
  const parsed = periodInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose an account and period." }, { status: 400 });

  try {
    const userId = (await getServerSession(authOptions))?.user?.id;
    if (!userId) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

    const { accountId, year, month, scope } = parsed.data;
    const account = await db.bankAccount.findUnique({
      where: { id: accountId }, select: { id: true, name: true, currency: true },
    });
    if (!account) return NextResponse.json({ error: "Bank account not found." }, { status: 404 });

    const firstMonth = scope === "month" ? month : 1;
    const reviews = [];
    for (let start = firstMonth; start <= month; start += 3) {
      reviews.push(...await Promise.all(
        Array.from({ length: Math.min(3, month - start + 1) }, async (_, offset) => {
          const selectedMonth = start + offset;
          const review = await reviewSavedDocuments(year, selectedMonth, userId, true, {
            bankAccountId: accountId, inspectOriginals: false,
          });
          return { month: selectedMonth, review };
        }),
      ));
    }

    const summary = summarizeFinancePeriod(reviews, account.currency);
    if (scope === "month") {
      return NextResponse.json(
        { account, summary, rows: reviews[0].review.rows },
        { headers: privateHeaders },
      );
    }

    const lastStatement = await db.bankStatement.findFirst({
      where: {
        bankAccountId: accountId, currency: account.currency, status: { not: "ARCHIVED" },
        statementDate: {
          gte: accountingMonthDates(year, 1).gte, lt: accountingMonthDates(year, month).lt,
        },
        closingBalance: { not: null },
      },
      select: { id: true, statementDate: true, closingBalance: true },
      orderBy: [{ statementDate: "desc" }, { id: "asc" }],
    });
    const closingStatement = lastStatement?.closingBalance == null ? null : {
      id: lastStatement.id,
      date: lastStatement.statementDate.toISOString().slice(0, 10),
      amount: Number(lastStatement.closingBalance),
    };
    return NextResponse.json({ account, summary, closingStatement }, { headers: privateHeaders });
  } catch (error) {
    console.error("EPOCH_FINANCE_PERIOD_REVIEW_FAILED", error instanceof Error ? error.name : "Unknown");
    return NextResponse.json({ error: "Finance review is temporarily unavailable." }, { status: 503 });
  }
}
