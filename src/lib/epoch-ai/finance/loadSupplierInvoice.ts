import "server-only";

import { db } from "@/lib/db";
import { readFinanceFile } from "@/lib/storage/finansFileStorage";
import { isInvoiceMimeType, prepareInvoiceDocument } from "./invoiceDocument";

const MAX_INVOICE_BYTES = 6 * 1024 * 1024;

export async function loadSupplierInvoice(
  payableId: string,
) {
  if (!payableId || payableId.length > 128) {
    throw new Error("Invalid payable ID.");
  }

  const payable = await db.supplierPayable.findUnique({
    where: { id: payableId },
    select: {
      documents: {
        where: {
          type: "SUPPLIER_INVOICE",
        },
        select: {
          id: true,
          originalFileName: true,
          storagePath: true,
          fileSize: true,
          mimeType: true,
        },
        orderBy: { createdAt: "desc" },
        take: 2,
      },
    },
  });

  if (!payable) {
    throw new Error("Supplier payable not found.");
  }

  if (payable.documents.length > 1) {
    return { status: "MULTIPLE" } as const;
  }

  const document = payable.documents[0];
  if (!document) {
    return { status: "MISSING" } as const;
  }

  if (
    !isInvoiceMimeType(document.mimeType) ||
    document.fileSize <= 0 ||
    document.fileSize > MAX_INVOICE_BYTES ||
    !/^https:\/\/[^/]+\.private\.blob\.vercel-storage\.com\//i.test(document.storagePath)
  ) {
    return { status: "UNSUPPORTED" } as const;
  }

  const bytes = await readFinanceFile(document.storagePath);
  if (!bytes || bytes.length !== document.fileSize) {
    return { status: "UNSUPPORTED" } as const;
  }

  const invoice = prepareInvoiceDocument(document.originalFileName, document.mimeType, bytes);
  if (!invoice) return { status: "UNSUPPORTED" } as const;

  return {
    status: "READY",
    document: {
      ...invoice,
      id: document.id,
    },
  } as const;
}
