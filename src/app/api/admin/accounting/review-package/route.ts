import { NextResponse } from "next/server";

import { prepareAccountantPackages } from "@/lib/accounting/prepareAccountantPackages";
import { reviewAccountantStatements } from "@/lib/accounting/reviewAccountantStatements";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const year = Number(params.get("year"));
  const month = Number(params.get("month"));
  if (!Number.isInteger(year) || year < 2000 || year > 2100 ||
    !Number.isInteger(month) || month < 1 || month > 12) {
    return NextResponse.json({ error: "Invalid accounting period." }, { status: 400 });
  }

  const [statementReview, packageReview] = await Promise.allSettled([
    reviewAccountantStatements(year, month),
    prepareAccountantPackages(year, month),
  ]);
  const warnings = [
    ...(statementReview.status === "fulfilled" ? statementReview.value.warnings : ["The statement review is temporarily unavailable."]),
    ...(packageReview.status === "fulfilled" ? packageReview.value.warnings : ["The ZIP review is temporarily unavailable."]),
  ];
  const packages = packageReview.status === "fulfilled" ? packageReview.value.packages : [];
  if (packageReview.status === "fulfilled" && !packages.length) {
    warnings.push("The review found no package attachments available for this month.");
  }

  return NextResponse.json({
    statementCount: statementReview.status === "fulfilled" ? statementReview.value.statementCount : null,
    statementLineCount: statementReview.status === "fulfilled" ? statementReview.value.statementLineCount : null,
    packageCount: packageReview.status === "fulfilled" ? packages.length : null,
    unavailableFiles: packageReview.status === "fulfilled" ? packageReview.value.unavailableFiles : [],
    warnings,
  }, { headers: { "Cache-Control": "no-store" } });
}
