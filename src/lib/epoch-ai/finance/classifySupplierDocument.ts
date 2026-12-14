export type SupplierDocumentKind =
  | "CONTRACT"
  | "QUOTATION"
  | "PROFORMA_INVOICE"
  | "INVOICE"
  | "CREDIT_NOTE"
  | "PAYMENT_RECEIPT"
  | "UNKNOWN";

type KnownKind = Exclude<SupplierDocumentKind, "UNKNOWN">;

const MAX_PREVIEW_CHARACTERS = 16_000;
const MAX_HEADING_LINES = 20;

const headingRules: readonly [KnownKind, string][] = [
  [
    "CONTRACT",
    "contract|supplier contract|hotel contract|agreement|contrato|contrat|vertrag|contratto",
  ],
  [
    "QUOTATION",
    "quotation|quote|commercial offer|offer|orcamento|proposta comercial|devis|angebot|presupuesto|offerta",
  ],
  [
    "PROFORMA_INVOICE",
    "pro\\s*forma invoice|invoice pro\\s*forma|fatura pro\\s*forma|factura pro\\s*forma|facture pro\\s*forma|pro\\s*forma rechnung|fattura pro\\s*forma",
  ],
  [
    "INVOICE",
    "invoice|final invoice|tax invoice|fatura|factura|facture|rechnung|fattura",
  ],
  [
    "CREDIT_NOTE",
    "credit note|nota de credito|avoir|note de credit|gutschrift|nota di credito",
  ],
  [
    "PAYMENT_RECEIPT",
    "payment receipt|receipt|recibo|recu|quittung|ricevuta",
  ],
];

function normalizeHeading(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const referenceSuffix =
  "(?:\\s*[:#]\\s*[a-z0-9][a-z0-9./_-]{0,59}" +
  "|\\s+(?:no\\.?|number|nr\\.?)\\s*[:#]?\\s*" +
  "[a-z0-9][a-z0-9./_-]{0,59})?";

export function classifySupplierDocument(
  text: string,
  registeredKind: SupplierDocumentKind,
) {
  const lines = text
    .slice(0, MAX_PREVIEW_CHARACTERS)
    .split(/\r?\n/)
    .map(normalizeHeading)
    .filter(Boolean)
    .slice(0, MAX_HEADING_LINES);

  const detectedKinds = headingRules
    .filter(([, pattern]) => {
      const expression = new RegExp(
        `^(?:${pattern})${referenceSuffix}$`,
      );

      return lines.some((line) => expression.test(line));
    })
    .map(([kind]) => kind);

  const suggestedKind: SupplierDocumentKind =
    detectedKinds.length === 1
      ? detectedKinds[0]
      : "UNKNOWN";

  const classificationStatus =
    detectedKinds.length === 0
      ? "NOT_ESTABLISHED"
      : detectedKinds.length > 1
        ? "AMBIGUOUS"
        : "CANDIDATE";

  const registrationReview =
    suggestedKind === "UNKNOWN" || registeredKind === "UNKNOWN"
      ? "NOT_ESTABLISHED"
      : suggestedKind === registeredKind
        ? "CONSISTENT_CANDIDATE"
        : "POSSIBLE_MISMATCH";

  return {
    registeredKind,
    suggestedKind,
    detectedKinds,
    classificationStatus,
    registrationReview,
    method: "LOCAL_HEADING_REVIEW" as const,
    administratorReviewRequired: true as const,
    identityVerified: false as const,
    paymentVerified: false as const,
    automaticAction: false as const,
  };
}