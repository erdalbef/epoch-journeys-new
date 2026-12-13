import "server-only";

import { NextResponse } from "next/server";

export function requireFinancialAiAuthorization(
  request: Request,
): NextResponse | null {
  if (request.headers.get("X-Epoch-AI-Authorization") === "confirmed") {
    return null;
  }

  return NextResponse.json(
    { error: "Explicit authorization for external AI processing is required." },
    {
      status: 403,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
