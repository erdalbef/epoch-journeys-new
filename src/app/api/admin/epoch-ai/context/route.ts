import { NextResponse } from "next/server";

import { findEpochAiRecords, isContextType, tourDateLabel } from "@/lib/epoch-ai/context";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;
  try {
    const url = new URL(request.url);
    const type = url.searchParams.get("type");
    if (!isContextType(type) || type === "none") {
      return NextResponse.json({ error: "Invalid record type." }, { status: 400 });
    }
    const id = url.searchParams.get("tourDates");
    if (id !== null) {
      const headers = { "Cache-Control": "no-store" };
      if (type !== "tour" || !id.trim() || id.length > 128) {
        return NextResponse.json({error:"Invalid tour selection."},{status:400,headers});
      }
      const dates = await tourDateLabel(id);
      if (!dates) return NextResponse.json({error:"Tour unavailable."},{status:404,headers});
      return NextResponse.json({dates},{headers});
    }
    const results = await findEpochAiRecords(type, url.searchParams.get("q") ?? "");
    return NextResponse.json({ results }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("EPOCH_AI_CONTEXT_SEARCH_ERROR", error instanceof Error ? error.name : "Unknown");
    return NextResponse.json({ error: "Could not search records." }, { status: 500 });
  }
}
