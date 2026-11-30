import "server-only";

import { createHash } from "node:crypto";
import type { FinanceDocumentType, Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { readStoredFinanceDocument } from "./readReviewDocument";

export type ExistingAccountingUpload = { label: string; href: string };

export function invoiceReference(value: string | null) {
  return (value ?? "").normalize("NFKC")
    .replace(/^\s*(?:(?:supplier\s+|final\s+|tax\s+)?invoice|credit\s+note|reference|ref)(?=[\s:#])\s*(?:number\b|no\.?\b|n[°º]|#|:)?[\s.:#-]*(?=\S)/i, "")
    .trim();
}

export function referenceKey(value: string | null) {
  return invoiceReference(value).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export function hashFinanceOriginal(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function fingerprintTag(hash: string) {
  return `sha256-${hash}`;
}

type UploadLookup = {
  hash: string;
  supplierId: string | null;
  referenceNumber: string | null;
  type: FinanceDocumentType | null;
  documentDate: Date | null;
};

const originalFields = { id: true, title: true, storagePath: true } satisfies Prisma.FinanceDocumentSelect;

function existing({ id, title }: { id: string; title: string }): ExistingAccountingUpload {
  return { label: title, href: `/api/admin/finance/documents/${encodeURIComponent(id)}/download` };
}

export function referenceQuery(reference: string) {
  const cleaned = invoiceReference(reference);
  const lastPart = cleaned.match(/[\p{L}\p{N}]+$/u)?.[0];
  return { contains: lastPart ?? cleaned, mode: "insensitive" as const };
}

const purchaseTypes: readonly FinanceDocumentType[] = ["SUPPLIER_INVOICE", "EXPENSE_INVOICE", "EXPENSE_RECEIPT"];

export async function findRecordedAccountingUpload(
  lookup: UploadLookup,
  repository: Pick<Prisma.TransactionClient, "financeDocument"> = db,
): Promise<ExistingAccountingUpload | null> {
  const exact = await repository.financeDocument.findFirst({
    where: { storedFileName: { contains: fingerprintTag(lookup.hash) } },
    select: originalFields,
  });
  if (exact) return existing(exact);

  const { supplierId, type, referenceNumber, documentDate } = lookup;
  const key = referenceKey(referenceNumber);
  if (!referenceNumber || !key || !type) return null;

  const isSales = type === "INVOICE" || type === "CREDIT_NOTE";
  const isPurchase = purchaseTypes.includes(type) || type === "SUPPLIER_CREDIT_NOTE";
  if (!isSales && (!supplierId || !isPurchase)) return null;

  const ref = referenceQuery(referenceNumber);
  const rows = await repository.financeDocument.findMany({
    where: {
      type: purchaseTypes.includes(type) && type !== "EXPENSE_RECEIPT"
        ? { in: ["SUPPLIER_INVOICE", "EXPENSE_INVOICE"] } : type,
      OR: [{ referenceNumber: ref }, { supplierPayable: { supplierInvoiceNumber: ref } },
        { expense: { supplierInvoiceNumber: ref } }, { salesDocument: { documentNumber: ref } }],
      ...(supplierId && isPurchase ? { AND: [{ OR: [
        { supplierId }, { expense: { supplierId } }, { supplierPayable: { supplierId } },
      ] }] } : isSales ? { accountingCategory: "SALES_INCOME" } : {}),
    },
    select: {
      ...originalFields, referenceNumber: true, documentDate: true,
      supplierPayable: { select: { supplierInvoiceNumber: true, invoiceDate: true } },
      expense: { select: { supplierInvoiceNumber: true, invoiceDate: true } },
      salesDocument: { select: { documentNumber: true, issueDate: true } },
    },
    take: 40,
  });
  const row = rows.find((candidate) => {
    // The uploaded document's reference takes precedence over a related payable number.
    const savedReference = candidate.referenceNumber ?? candidate.supplierPayable?.supplierInvoiceNumber ??
      candidate.expense?.supplierInvoiceNumber ?? candidate.salesDocument?.documentNumber ?? null;
    const savedDate = candidate.documentDate ?? candidate.supplierPayable?.invoiceDate ??
      candidate.expense?.invoiceDate ?? candidate.salesDocument?.issueDate;
    return referenceKey(savedReference) === key && (!documentDate || !savedDate ||
      documentDate.toISOString().slice(0, 10) === savedDate.toISOString().slice(0, 10));
  });
  return row ? existing(row) : null;
}

export async function findLegacyAccountingOriginal(hash: string, file: Pick<File, "name" | "size">) {
  const where = { fileSize: file.size };
  const [sameName, sameSize] = await Promise.all([
    db.financeDocument.findMany({
      where: { ...where, originalFileName: { equals: file.name, mode: "insensitive" } },
      select: originalFields, orderBy: { createdAt: "desc" }, take: 8,
    }),
    db.financeDocument.findMany({
      where, select: originalFields, orderBy: { createdAt: "desc" }, take: 12,
    }),
  ]);
  const candidates = [...new Map([...sameName, ...sameSize].map((candidate) => [candidate.id, candidate])).values()];
  for (let i = 0; i < candidates.length; i += 4) {
    const matches = await Promise.all(candidates.slice(i, i + 4).map(async (candidate) => {
      try {
        const bytes = await readStoredFinanceDocument(candidate.storagePath);
        return hashFinanceOriginal(bytes) === hash ? existing(candidate) : null;
      } catch {
        return null;
      }
    }));
    const match = matches.find((candidate) => candidate !== null);
    if (match) return match;
  }
  return null;
}
