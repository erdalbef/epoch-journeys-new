import { NextResponse } from "next/server";
import { get } from "@vercel/blob";

import { db } from "@/lib/db";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
};

function failure(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: privateHeaders },
  );
}

function safeDownloadName(fileName: string) {
  return fileName
    .replace(/[\x00-\x1f\x7f"\\/]/g, "_")
    .trim() || "document";
}

export async function GET(
  _request: Request,
  context: RouteContext,
) {
  try {
    const denied = await requireAdminApiAccess();

    if (denied) {
      for (const [name, value] of Object.entries(privateHeaders)) {
        denied.headers.set(name, value);
      }
      return denied;
    }

    const { id } = await context.params;

    if (!id) {
      return failure("Document ID is required.", 400);
    }

    const document = await db.financeDocument.findUnique({
      where: { id },
      select: {
        id: true,
        originalFileName: true,
        storagePath: true,
        mimeType: true,
      },
    });

    if (!document) {
      return failure("Finance document not found.", 404);
    }

    const blobResult = await get(document.storagePath, {
      access: "private",
    });

    if (!blobResult?.stream) {
      return failure("The original document could not be found.", 404);
    }

    const name = safeDownloadName(document.originalFileName);
    const fallback = name.replace(/[^a-zA-Z0-9._ -]/g, "_");

    const encoded = encodeURIComponent(name).replace(
      /['()*]/g,
      char => "%" + char.charCodeAt(0).toString(16).toUpperCase(),
    );

    return new Response(blobResult.stream, {
      status: 200,
      headers: {
        ...privateHeaders,
        "Content-Type":
          blobResult.blob.contentType ||
          document.mimeType ||
          "application/octet-stream",
        "Content-Disposition":
          `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`,
      },
    });
  } catch (error) {
    console.error(
      "FINANCE_DOCUMENT_DOWNLOAD_ERROR",
      error instanceof Error ? error.name : "Unknown",
    );

    return failure("Failed to download finance document.", 500);
  }
}
