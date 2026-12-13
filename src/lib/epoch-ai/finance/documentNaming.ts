export const documentTypeLabels: Record<string, string> = {
  PROFORMA: "Proforma Invoice",
  DEPOSIT_INVOICE: "Deposit Invoice",
  FINAL_INVOICE: "Final Invoice",
  CREDIT_NOTE: "Credit Note"
};

export const purposeLabels: Record<string, string> = {
  OFFICE_SOFTWARE: "Office Software",
  OTHER_OVERHEAD: "Other Overhead",
  TOUR_SUPPLIER_SERVICE: "Tour Supplier Service"
};

const filenameTypes: Record<string, string> = {
  PROFORMA: "Proforma-Invoice",
  DEPOSIT_INVOICE: "Deposit-Invoice",
  FINAL_INVOICE: "Invoice",
  CREDIT_NOTE: "Credit-Note"
};

const abbreviations: Record<string, string> = {
  ltd: "Ltd",
  llc: "LLC",
  llp: "LLP",
  inc: "Inc",
  ood: "OOD",
  eood: "EOOD",
  lda: "Lda",
  gmbh: "GmbH",
  ag: "AG",
  sa: "SA",
  sas: "SAS",
  sarl: "SARL",
  bv: "BV",
  vat: "VAT",
  usa: "USA",
  uk: "UK",
  eu: "EU",
  ibm: "IBM",
  dhl: "DHL"
};

function ownValue(
  map: Record<string, string>,
  key: string
): string {
  return Object.prototype.hasOwnProperty.call(map, key)
    ? map[key]
    : "";
}

export function readableName(value: string): string {
  return value.normalize("NFC").replace(
    /[\p{L}\p{M}\p{N}]+/gu,
    word => {
      const lower = word.toLowerCase();
      const abbreviation = ownValue(abbreviations, lower);

      if (abbreviation) return abbreviation;

      if (
        word !== word.toUpperCase() &&
        word !== word.toLowerCase()
      ) {
        return word;
      }

      return lower.charAt(0).toUpperCase() + lower.slice(1);
    }
  );
}

function safeSegment(value: string): string {
  return value.normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}-]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const date = new Date(value + "T00:00:00Z");

  return !value.startsWith("0000-") &&
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function canonicalAmount(value: string): string {
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) return "";

  const [whole, fraction = ""] = value.split(".");

  return whole.replace(/^0+(?=\d)/, "") +
    "." + fraction.padEnd(2, "0");
}

export type NamingInput = {
  originalFileName: string;
  proofCode?: string;
  supplierName?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  documentType?: string;
  invoiceTotal?: string;
  currency?: string;
};

export function proposeDocumentName(input: NamingInput) {
  const issues: string[] = [];

  const proof = (input.proofCode ?? "").trim().toUpperCase();
  const date = (input.invoiceDate ?? "").trim();

  const supplier = safeSegment(
    readableName(input.supplierName ?? "")
  );

  const reference = safeSegment(
    (input.invoiceNumber ?? "").trim()
  );

  const documentType = ownValue(
    filenameTypes,
    input.documentType ?? ""
  );

  const currency = (input.currency ?? "").trim().toUpperCase();

  const amount = canonicalAmount(
    (input.invoiceTotal ?? "").trim()
  );

  const extension =
    input.originalFileName.match(/\.(pdf|jpe?g|png|webp)$/i)
      ?.[1].toLowerCase() ?? "";

  if (proof && !/^[DPW]\d{1,6}$/.test(proof)) {
    issues.push("Review the proof code.");
  }

  if (!validDate(date)) {
    issues.push("Review the invoice date.");
  }

  if (!supplier) {
    issues.push("Supplier name is missing.");
  }

  if (!reference) {
    issues.push("Invoice reference is missing.");
  }

  if (!documentType) {
    issues.push("Review the document type.");
  }

  if (!/^[A-Z]{3}$/.test(currency)) {
    issues.push("Review the currency.");
  }

  if (!amount) {
    issues.push("Review the invoice amount.");
  }

  if (!extension) {
    issues.push("Unsupported file extension.");
  }

  if (issues.length) {
    return { filename: null, issues };
  }

  const filename = [
    proof,
    date,
    supplier,
    documentType,
    reference,
    currency + "-" + amount
  ].filter(Boolean).join("_") + "." + extension;

  if (new TextEncoder().encode(filename).length > 240) {
    return {
      filename: null,
      issues: ["Proposed filename is too long. Manual naming review required."]
    };
  }

  return { filename, issues };
}