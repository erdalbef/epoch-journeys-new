import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { readBoundedStream } from "@/lib/documents/readBoundedStream";

import crypto from "node:crypto";
import {
  mkdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import {
  del,
  get,
  put,
} from "@vercel/blob";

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
  localAbsolutePath: string | null;
};

function blobStorageEnabled() {
  return Boolean(
    process.env.VERCEL_OIDC_TOKEN?.trim() ||
      process.env.BLOB_READ_WRITE_TOKEN?.trim(),
  );
}

function isActualVercelDeployment() {
  return Boolean(
    process.env.VERCEL_URL ||
      process.env.VERCEL_REGION,
  );
}

function isPrivateBlobUrl(
  storagePath: string,
) {
  try {
    const url =
      new URL(storagePath);

    return (
      url.hostname.endsWith(
        ".private.blob.vercel-storage.com",
      ) ||
      url.hostname ===
        "private.blob.vercel-storage.com"
    );
  } catch {
    return false;
  }
}

function isHttpUrl(
  storagePath: string,
) {
  return /^https?:\/\//i.test(
    storagePath,
  );
}

function cleanSupplierId(
  supplierId: string,
) {
  return supplierId
    .replace(
      /[^a-zA-Z0-9_-]/g,
      "",
    )
    .slice(
      0,
      100,
    );
}

export async function saveSupplierContractFile({
  file,
  supplierId,
  safeFileName,
}: SaveSupplierContractFileInput): Promise<SavedSupplierContractFile> {
  const originalFileName =
    file.name ||
    safeFileName;

  const storedFileName =
    `${Date.now()}-${crypto.randomUUID()}-${safeFileName}`;

  const safeSupplierId =
    cleanSupplierId(
      supplierId,
    );

  if (!safeSupplierId) {
    throw new Error(
      "Invalid supplier ID for contract storage.",
    );
  }

  /*
   * ============================================================
   * PRIVATE VERCEL BLOB
   * ============================================================
   *
   * Supplier contracts may contain confidential commercial
   * conditions, negotiated rates, signatures and payment terms.
   *
   * Therefore they use PRIVATE Blob storage.
   * ============================================================
   */

  if (
    blobStorageEnabled()
  ) {
    const blobPath =
      `supplier-contracts/${safeSupplierId}/${storedFileName}`;

    const blob =
      await put(
        blobPath,
        file,
        {
          access:
            "private",

          addRandomSuffix:
            false,

          contentType:
            file.type ||
            "application/octet-stream",
        },
      );

    return {
      originalFileName,

      storedFileName,

      storagePath:
        blob.url,

      mimeType:
        file.type ||
        "application/octet-stream",

      fileSize:
        file.size,

      localAbsolutePath:
        null,
    };
  }

  /*
   * ============================================================
   * VERCEL WITHOUT BLOB
   * ============================================================
   *
   * Never write into /var/task/public.
   * ============================================================
   */

  if (
    isActualVercelDeployment()
  ) {
    throw new Error(
      "Private supplier contract storage is not configured for this Vercel deployment. Check the connected Blob store and Vercel Blob authentication.",
    );
  }

  /*
   * ============================================================
   * LOCAL DEVELOPMENT FALLBACK
   * ============================================================
   *
   * Local only:
   *
   * public/uploads/supplier-contracts/{supplierId}/
   * ============================================================
   */

  const relativeFolder =
    path.join(
      "uploads",
      "supplier-contracts",
      safeSupplierId,
    );

  const absoluteFolder =
    path.join(
      process.cwd(),
      "public",
      relativeFolder,
    );

  await mkdir(
    absoluteFolder,
    {
      recursive:
        true,
    },
  );

  const localAbsolutePath =
    path.join(
      absoluteFolder,
      storedFileName,
    );

  await writeFile(
    localAbsolutePath,
    Buffer.from(
      await file.arrayBuffer(),
    ),
  );

  const publicPath =
    `/${relativeFolder
      .split(
        path.sep,
      )
      .join(
        "/",
      )}/${storedFileName}`;

  return {
    originalFileName,

    storedFileName,

    storagePath:
      publicPath,

    mimeType:
      file.type ||
      "application/octet-stream",

    fileSize:
      file.size,

    localAbsolutePath,
  };
}

export async function deleteSupplierContractFile(
  storagePath: string,
) {
  /*
   * ============================================================
   * VERCEL BLOB
   * ============================================================
   */

  if (
    isHttpUrl(
      storagePath,
    )
  ) {
    if (
      !blobStorageEnabled()
    ) {
      console.warn(
        "Unable to delete supplier contract Blob because Vercel Blob authentication is not configured.",
      );

      return;
    }

    await del(
      storagePath,
    );

    return;
  }

  /*
   * ============================================================
   * LOCAL DEVELOPMENT FILE
   * ============================================================
   */

  if (
    !storagePath.startsWith(
      "/uploads/supplier-contracts/",
    )
  ) {
    return;
  }

  const relativePath =
    storagePath.replace(
      /^\/+/,
      "",
    );

  const supplierContractsRoot =
    path.resolve(
      process.cwd(),
      "public",
      "uploads",
      "supplier-contracts",
    );

  const absolutePath =
    path.resolve(
      process.cwd(),
      "public",
      relativePath,
    );

  const relativeToRoot =
    path.relative(
      supplierContractsRoot,
      absolutePath,
    );

  /*
   * Security:
   * Never allow deletion outside
   * public/uploads/supplier-contracts.
   */

  if (
    relativeToRoot.startsWith(
      "..",
    ) ||
    path.isAbsolute(
      relativeToRoot,
    )
  ) {
    return;
  }

  await unlink(
    absolutePath,
  ).catch(
    () =>
      undefined,
  );
}


export const MAX_CONTRACT_DOWNLOAD_BYTES = 20 * 1024 * 1024;

export async function readSupplierContractFile(
  storagePath: string,
  supplierId: string,
): Promise<Buffer> {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(supplierId)) {
    throw new Error("Invalid contract storage location.");
  }

  const prefix = `supplier-contracts/${supplierId}/`;

  function validFileName(name: string) {
    return /^[a-zA-Z0-9._-]{1,255}$/.test(name)
      && name !== "."
      && name !== "..";
  }

  if (storagePath.startsWith("/uploads/")) {
    if (
      process.env.NODE_ENV !== "development" ||
      isActualVercelDeployment()
    ) {
      throw new Error("Local contract storage is unavailable.");
    }

    const expected = `/uploads/${prefix}`;

    if (
      !storagePath.startsWith(expected) ||
      !validFileName(storagePath.slice(expected.length))
    ) {
      throw new Error("Invalid local contract location.");
    }

    const contractsRoot = await realpath(
      path.resolve("public", "uploads", "supplier-contracts"),
    );

    const supplierRoot = await realpath(
      path.resolve(contractsRoot, supplierId),
    );

    const file = await realpath(
      path.resolve("public", storagePath.slice(1)),
    );

    if (
      !supplierRoot.startsWith(contractsRoot + path.sep) ||
      !file.startsWith(supplierRoot + path.sep)
    ) {
      throw new Error("Invalid local contract location.");
    }

    const info = await stat(file);

    if (!info.isFile() || info.size > MAX_CONTRACT_DOWNLOAD_BYTES) {
      throw new Error("Invalid contract file size.");
    }

    const stream = Readable.toWeb(
      createReadStream(file),
    ) as ReadableStream<Uint8Array>;

    return Buffer.from(
      await readBoundedStream(stream, MAX_CONTRACT_DOWNLOAD_BYTES),
    );
  }

  const url = new URL(storagePath);

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash
  ) {
    throw new Error("Invalid contract storage location.");
  }

  const expectedPath = `/${prefix}`;

  if (
    !url.pathname.startsWith(expectedPath) ||
    !validFileName(url.pathname.slice(expectedPath.length))
  ) {
    throw new Error("Contract storage ownership not established.");
  }

  const abortSignal = AbortSignal.timeout(15_000);

  if (
    isPrivateBlobUrl(url.href) &&
    url.hostname.endsWith(".private.blob.vercel-storage.com")
  ) {
    const result = await get(url.href, {
      access: "private",
      abortSignal,
    });

    if (!result || result.statusCode !== 200 || !result.stream) {
      throw new Error("Stored contract unavailable.");
    }

    return Buffer.from(
      await readBoundedStream(
        result.stream,
        MAX_CONTRACT_DOWNLOAD_BYTES,
      ),
    );
  }

  // Restricted compatibility for existing public Blob records.
  if (url.hostname.endsWith(".public.blob.vercel-storage.com")) {
    const result = await fetch(url.href, {
      cache: "no-store",
      redirect: "error",
      signal: abortSignal,
    });

    if (!result.ok || !result.body) {
      throw new Error("Stored contract unavailable.");
    }

    return Buffer.from(
      await readBoundedStream(
        result.body,
        MAX_CONTRACT_DOWNLOAD_BYTES,
      ),
    );
  }

  throw new Error("Unsupported contract storage location.");
}