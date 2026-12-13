export type FinancialEvidence = {
  originalFileName: string;
  sha256?: string;
  proofCode?: string;
  entityLabel?: string;
  supplierName?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  documentType?: string;
  invoiceTotal?: string;
  currency?: string;
};

export type ComparisonStatus =
  | "exact-file"
  | "possible-duplicate"
  | "discrepancy"
  | "related"
  | "review"
  | "different-entity"
  | "no-match";

export const comparisonLabels: Record<ComparisonStatus, string> = {
  "exact-file": "Exact File Duplicate",
  "possible-duplicate": "Possible Financial Duplicate",
  discrepancy: "Financial Discrepancy",
  related: "Potentially Related Documents",
  review: "Manual Review Required",
  "different-entity": "Separate Entity Review",
  "no-match": "No Match Found"
};

function normalized(value?: string): string {
  return (value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function supplierKey(value?: string): string {
  return normalized(value)
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

function compactReference(value?: string): string {
  return normalized(value)
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function validHash(value?: string): string {
  const hash = (value ?? "").toLowerCase();
  return /^[a-f0-9]{64}$/.test(hash) ? hash : "";
}

function amountKey(value?: string): string {
  const amount = (value ?? "").trim();

  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(amount)) {
    return "";
  }

  const [whole, fraction = ""] = amount.split(".");

  return whole.replace(/^0+(?=\d)/, "") +
    "." + fraction.padEnd(2, "0");
}

function dateKey(value?: string): string {
  const date = (value ?? "").trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      date.startsWith("0000-")) return "";

  const parsed = new Date(date + "T00:00:00Z");

  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === date
      ? date
      : "";
}

function currencyKey(value?: string): string {
  const code = (value ?? "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : "";
}

function typeKey(value?: string): string {
  const type = (value ?? "").trim().toUpperCase();

  return [
    "PROFORMA",
    "DEPOSIT_INVOICE",
    "FINAL_INVOICE",
    "CREDIT_NOTE"
  ].includes(type) ? type : "";
}

function result(
  status: ComparisonStatus,
  reasons: string[]
) {
  return {
    status,
    label: comparisonLabels[status],
    reasons,
    automaticAction: false as const
  };
}

export function compareFinancialEvidence(
  a: FinancialEvidence,
  b: FinancialEvidence
) {
  const entityA = normalized(a.entityLabel);
  const entityB = normalized(b.entityLabel);

  const hashA = validHash(a.sha256);
  const hashB = validHash(b.sha256);

  if (hashA && hashA === hashB) {
    return result("exact-file", [
      "Identical SHA-256 file fingerprints.",
      ...(entityA && entityB && entityA !== entityB
        ? ["Different entity labels require review."]
        : []),
      "Preserve both original evidence references."
    ]);
  }

  if (entityA && entityB && entityA !== entityB) {
    return result("different-entity", [
      "The supplied legal entity labels differ.",
      "Do not combine financial obligations across entities."
    ]);
  }

  const supplierA = supplierKey(a.supplierName);
  const supplierB = supplierKey(b.supplierName);

  const refA = normalized(a.invoiceNumber);
  const refB = normalized(b.invoiceNumber);

  if (!supplierA || !supplierB || !refA || !refB ||
      !compactReference(a.invoiceNumber) ||
      !compactReference(b.invoiceNumber)) {
    return result("review", [
      "Supplier identity or invoice reference is missing."
    ]);
  }

  if (supplierA !== supplierB) {
    return result("no-match", [
      "Supplier names do not match.",
      "Supplier identity is not independently verified."
    ]);
  }

  if (refA !== refB) {
    const compactA = compactReference(a.invoiceNumber);
    const compactB = compactReference(b.invoiceNumber);

    if (compactA && compactA === compactB) {
      return result("review", [
        "References match only after punctuation removal.",
        "Verify the original printed references."
      ]);
    }

    return result("no-match", [
      "Invoice references differ."
    ]);
  }

  const reasons = [
    "Normalized supplier names and invoice references match."
  ];

  const typeA = typeKey(a.documentType);
  const typeB = typeKey(b.documentType);

  if (typeA && typeB && typeA !== typeB) {
    return result("related", [
      ...reasons,
      "Document types differ.",
      "Do not automatically combine or deduct these amounts."
    ]);
  }

  const pairs = [
    ["Invoice date", dateKey(a.invoiceDate), dateKey(b.invoiceDate)],
    ["Invoice amount", amountKey(a.invoiceTotal), amountKey(b.invoiceTotal)],
    ["Currency", currencyKey(a.currency), currencyKey(b.currency)]
  ];

  const differences: string[] = [];
  const missing: string[] = [];

  for (const [label, left, right] of pairs) {
    if (!left || !right) {
      missing.push(label + " is missing or invalid.");
    } else if (left !== right) {
      differences.push(label + " differs.");
    } else {
      reasons.push(label + " matches.");
    }
  }

  if (differences.length) {
    return result("discrepancy", [
      ...reasons,
      ...differences,
      ...missing
    ]);
  }

  if (!typeA || !typeB) {
    missing.push("Document type requires verification.");
  }

  if (!entityA || !entityB) {
    missing.push("Legal entity label is missing.");
  }

  if (missing.length) {
    return result("review", [
      ...reasons,
      ...missing
    ]);
  }

  return result("possible-duplicate", [
    ...reasons,
    "Document types and entity labels match.",
    "Supplier and legal entity identities remain unverified.",
    "Administrator review is required."
  ]);
}