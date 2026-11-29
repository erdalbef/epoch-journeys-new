export const MAX_INVOICE_DRAFT_BYTES = 4 * 1024 * 1024;

const invoiceMimeTypes = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

type InvoiceMimeType = (typeof invoiceMimeTypes)[number];

export type InvoiceDocument = {
  fileName: string;
  mimeType: InvoiceMimeType;
  content: string;
};

export function isInvoiceMimeType(mimeType: string): mimeType is InvoiceMimeType {
  return invoiceMimeTypes.some((supported) => supported === mimeType);
}

export function invoiceMimeTypeFromFilename(fileName: string): InvoiceMimeType | undefined {
  switch (fileName.slice(fileName.lastIndexOf(".")).toLowerCase()) {
    case ".pdf":
      return "application/pdf";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
  }
}

function hasInvoiceSignature(bytes: Buffer, mimeType: InvoiceMimeType): boolean {
  switch (mimeType) {
    case "application/pdf":
      return bytes.toString("latin1", 0, 5) === "%PDF-";
    case "image/jpeg":
      return bytes.toString("hex", 0, 3) === "ffd8ff";
    case "image/png":
      return bytes.toString("hex", 0, 8) === "89504e470d0a1a0a";
    case "image/webp":
      return bytes.toString("latin1", 0, 4) === "RIFF" &&
        bytes.toString("latin1", 8, 12) === "WEBP";
  }
}

export function prepareInvoiceDocument(
  fileName: string,
  mimeType: InvoiceMimeType,
  bytes: Buffer,
): InvoiceDocument | null {
  if (!hasInvoiceSignature(bytes, mimeType)) return null;

  return {
    fileName,
    mimeType,
    content: `data:${mimeType};base64,${bytes.toString("base64")}`,
  };
}
