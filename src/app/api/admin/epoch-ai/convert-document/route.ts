import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { authOptions } from "@/lib/authOptions";
import { convertDocument } from "@/lib/documents/convertDocument";
import {
  conversionMimeTypes, DocumentConversionError, isConversionSource, isConversionTarget, MAX_CONVERSION_BYTES,
} from "@/lib/documents/conversionFormats";
import { readBoundedStream } from "@/lib/documents/readBoundedStream";
import { checkEpochAiRateLimit } from "@/lib/epoch-ai/aiRateLimit";
import { isTrustedEpochAiOrigin } from "@/lib/epoch-ai/trustedOrigin";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const denied = await requireAdminApiAccess();
  if (denied) return denied;

  if (!isTrustedEpochAiOrigin(request.headers.get("origin"), {
    nextAuthUrl: process.env.NEXTAUTH_URL,
    publicAppUrl: process.env.NEXT_PUBLIC_APP_URL,
    allowedOrigin: process.env.EPOCH_AI_ALLOWED_ORIGIN,
  })) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });

  const { searchParams } = new URL(request.url);
  const source = searchParams.get("from") ?? "";
  const target = searchParams.get("to") ?? "";
  if (!isConversionSource(source) || !isConversionTarget(source, target)) {
    return NextResponse.json({ error: "Choose a supported input and output format." }, { status: 400 });
  }

  const body = request.body;
  if (!body) return NextResponse.json({ error: "Choose a document to convert." }, { status: 400 });
  if (Number(request.headers.get("content-length")) > MAX_CONVERSION_BYTES) {
    return NextResponse.json({ error: "Choose a file up to 4 MB." }, { status: 413 });
  }

  try {
    const userId = (await getServerSession(authOptions))?.user?.id;
    if (!userId) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const limit = await checkEpochAiRateLimit(userId);
    if (!limit.allowed) {
      return NextResponse.json({ error: "Request limit reached. Try again later." }, {
        status: 429, headers: { "Retry-After": String(limit.retryAfter) },
      });
    }

    const bytes = await readBoundedStream(body, MAX_CONVERSION_BYTES);
    if (!bytes.length) return NextResponse.json({ error: "The file is empty." }, { status: 400 });
    const result = await convertDocument(bytes, source, target);
    if (result.byteLength > MAX_CONVERSION_BYTES) {
      return NextResponse.json({ error: "The converted file exceeds 4 MB. Split the source and convert smaller files." }, { status: 413 });
    }

    return new Response(new Uint8Array(result), {
      headers: {
        "Content-Type": conversionMimeTypes[target],
        "Content-Disposition": `attachment; filename="converted.${target}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof RangeError) return NextResponse.json({ error: "Choose a file up to 4 MB." }, { status: 413 });
    if (error instanceof DocumentConversionError) return NextResponse.json({ error: error.message }, { status: 422 });
    console.error("EPOCH_DOCUMENT_CONVERSION_FAILED", error instanceof Error ? error.name : "Unknown");
    return NextResponse.json({ error: "Document conversion is temporarily unavailable." }, { status: 500 });
  }
}
