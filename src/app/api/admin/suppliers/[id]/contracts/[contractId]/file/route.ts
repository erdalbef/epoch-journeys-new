import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import {
  MAX_CONTRACT_DOWNLOAD_BYTES, MAX_SUPPLIER_BUNDLE_BYTES,
  readSupplierContractFile,
} from "@/lib/storage/supplierContractFileStorage";

export const runtime = "nodejs";

type Context = {
  params: Promise<{
    id: string;
    contractId: string;
  }>;
};

function reply(error: string, status: number) {
  return NextResponse.json(
    { error },
    {
      status,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

function contentDisposition(name: string, inline: boolean) {
  const clean = name
    .replace(/[\x00-\x1f\x7f"\\/]/g, "_")
    .slice(0, 180) || "supplier-contract";

  const fallback = clean.replace(/[^a-zA-Z0-9._-]/g, "_");

  const encoded = encodeURIComponent(clean).replace(
    /['()*]/g,
    (value) => "%" + value.charCodeAt(0).toString(16).toUpperCase(),
  );

  return `${inline ? "inline" : "attachment"}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export async function GET(
  _request: Request,
  context: Context,
) {
  try {
    const denied = await requireAdminApiAccess();

    if (denied) {
      denied.headers.set("Cache-Control", "private, no-store");
      denied.headers.set("X-Content-Type-Options", "nosniff");
      return denied;
    }

    const { id: supplierId, contractId } = await context.params;

    const contract = await db.supplierContract.findFirst({
      where: { id: contractId, supplierId },
      select: {
        id: true,
        documentUrl: true,
        originalFileName: true,
        mimeType: true,
        fileSize: true,
      },
    });

    if (!contract || !contract.documentUrl) {
      return reply("Supplier contract document not found.", 404);
    }

    if (
      contract.fileSize !== null &&
      contract.fileSize > (contract.originalFileName==="supplier-documents.zip" && contract.mimeType==="application/zip" ? MAX_SUPPLIER_BUNDLE_BYTES : MAX_CONTRACT_DOWNLOAD_BYTES)
    ) {
      return reply("Contract exceeds the supported download size.", 413);
    }

    const bytes = await readSupplierContractFile(
      contract.documentUrl,
      supplierId,
    );

    if (!bytes.length) {
      return reply("Stored contract is unavailable.", 404);
    }

    const name = contract.originalFileName || "supplier-contract";

    const pdf = name.toLowerCase().endsWith(".pdf")
      && bytes.subarray(0, 5).toString("ascii") === "%PDF-";

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": pdf
          ? "application/pdf"
          : "application/octet-stream",
        "Content-Disposition": contentDisposition(name, pdf),
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    console.error(
      "SUPPLIER_CONTRACT_FILE_ERROR",
      error instanceof Error ? error.name : "Unknown",
    );

    return reply("Could not open supplier contract.", 500);
  }
}