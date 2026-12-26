import "server-only";

import crypto from "node:crypto";
import { get, put } from "@vercel/blob";
import { readBoundedStream } from "@/lib/documents/readBoundedStream";

type SaveSupplierContractFileInput = {
  file: File;
  supplierId: string;
  safeFileName: string;
};

export type SavedSupplierContractFile = {
  originalFileName: string;
  storedFileName: string;
  storagePath: string;
  mimeType: string;
  fileSize: number;
  localAbsolutePath: null;
};

export const MAX_CONTRACT_DOWNLOAD_BYTES = 20 * 1024 * 1024;

// Only bundles rebuilt by the importer have the larger download allowance.
export const MAX_SUPPLIER_BUNDLE_BYTES=51*1024*1024;
function validSupplierId(id: string) {
  return id.length >= 1 && id.length <= 100 && !/[^a-zA-Z0-9_-]/.test(id);
}
function validFileName(name: string) {
  return name.length >= 1 && name.length <= 255 && !/[^a-zA-Z0-9._-]/.test(name) && name !== "." && name !== "..";
}

// Canonical, supplier-scoped, private provider URL only. No raw public URLs,
// local static files, credentials, escaped path segments or arbitrary redirects.
function privateContractPath(storagePath: string, supplierId: string): string {
  if (!validSupplierId(supplierId)) throw new Error("Invalid supplier storage location.");
  const url = new URL(storagePath);
  const prefix = `/supplier-contracts/${supplierId}/`;
  if (
    url.href !== storagePath ||
    url.protocol !== "https:" ||
    !/^[a-z0-9-]+\.private\.blob\.vercel-storage\.com$/.test(url.hostname) ||
    url.username || url.password || url.port || url.search || url.hash ||
    !url.pathname.startsWith(prefix) ||
    !validFileName(url.pathname.slice(prefix.length))
  ) {
    throw new Error("Private supplier contract location not established.");
  }
  return url.pathname.slice(1);
}

export async function saveSupplierContractFile({
  file, supplierId, safeFileName,
}: SaveSupplierContractFileInput): Promise<SavedSupplierContractFile> {
  if (!validSupplierId(supplierId) || !validFileName(safeFileName)) {
    throw new Error("Invalid supplier contract storage name.");
  }
  const limit=safeFileName==="supplier-documents.zip"&&file.type==="application/zip"?MAX_SUPPLIER_BUNDLE_BYTES:MAX_CONTRACT_DOWNLOAD_BYTES;
  if (!file.size || file.size > limit) {
    throw new Error("Invalid supplier contract file size.");
  }
  // Fail closed in every environment. Never save confidential files under public/.
  if (!process.env.VERCEL_OIDC_TOKEN?.trim() && !process.env.BLOB_READ_WRITE_TOKEN?.trim()) {
    throw new Error("Private supplier contract storage is not configured.");
  }
  const storedFileName = `${Date.now()}-${crypto.randomUUID()}-${safeFileName}`;
  if (!validFileName(storedFileName)) throw new Error("Contract filename exceeds the storage limit.");
  const blobPath = `supplier-contracts/${supplierId}/${storedFileName}`;
  const mimeType = file.type || "application/octet-stream";
  const blob = await put(blobPath, file, {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: false,
    contentType: mimeType,
  });
  if (blob.pathname !== blobPath || privateContractPath(blob.url, supplierId) !== blobPath) {
    // No blind deletion of a provider response with an unexpected location.
    throw new Error("Private supplier contract storage response could not be verified.");
  }
  return {
    originalFileName: file.name || safeFileName,
    storedFileName, storagePath: blob.url, mimeType, fileSize: file.size,
    localAbsolutePath: null,
  };
}

// No deletion API is exported. A failed response after a transaction may be an
// unknown commit outcome. Retain private objects for controlled reconciliation.
export async function readSupplierContractFile(storagePath: string, supplierId: string): Promise<Buffer> {
  const expectedPath = privateContractPath(storagePath, supplierId);
  const limit=expectedPath.endsWith("-supplier-documents.zip")?MAX_SUPPLIER_BUNDLE_BYTES:MAX_CONTRACT_DOWNLOAD_BYTES;
  const result = await get(storagePath, {
    access: "private",
    useCache: false,
    abortSignal: AbortSignal.timeout(15_000),
  });
  if (!result || result.statusCode !== 200 || !result.stream) {
    throw new Error("Stored contract unavailable.");
  }
  if (
    result.blob?.url !== storagePath ||
    result.blob?.pathname !== expectedPath ||
    typeof result.blob.size !== "number" ||
    !Number.isSafeInteger(result.blob.size) ||
    result.blob.size < 1 || result.blob.size > limit
  ) {
    await result.stream.cancel().catch(() => undefined);
    throw new Error("Private contract metadata could not be verified.");
  }
  const bytes = Buffer.from(await readBoundedStream(result.stream, limit));
  if (bytes.length !== result.blob.size) throw new Error("Stored contract size changed.");
  return bytes;
}
