export type PaymentEvidence = {
  currency: string;
  amount: number;
  direction: "IN" | "OUT";
  reference: string | null;
  description: string | null;
};

export type DocumentEvidence = {
  currency?: string;
  amounts: number[];
  direction: "IN" | "OUT";
  references: (string | null)[];
  names: (string | null)[];
};

export function normalizeEvidence(value: string | null | undefined) {
  return (value ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function moneyCents(amount: number) {
  return Math.round(amount * 100);
}

function normalizedName(value: string | null) {
  return normalizeEvidence(value).normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("ı", "i");
}

const genericNames = new Set(["ltd", "limited", "company", "group", "hotel", "services", "travel", "epoc", "epoch", "journeys"]);

export function comparePaymentEvidence(payment: PaymentEvidence, document: DocumentEvidence): string[] {
  if (payment.direction !== document.direction || (document.currency && payment.currency !== document.currency)) return [];

  const matchingAmount = document.amounts.some((amount) => moneyCents(payment.amount) === moneyCents(amount));
  if (document.amounts.length && !matchingAmount) return [];

  const bankText = normalizeEvidence(`${payment.reference ?? ""} ${payment.description ?? ""}`);
  const bankNames = normalizedName(bankText);
  const tokens = new Set(bankNames.split(" "));
  const bankReference = bankText.replaceAll(" ", "");
  const matchingReference = document.references.some((reference) => {
    const normalized = normalizeEvidence(reference);
    const compact = normalized.replaceAll(" ", "");
    return normalized.length >= 5 && (
      ` ${bankText} `.includes(` ${normalized} `) ||
      (compact.length >= 7 && bankReference.includes(compact) && /\d/.test(compact))
    );
  });
  const matchingName = document.names.some((name) => {
    const normalized = normalizedName(name);
    if (!normalized) return false;
    const distinctive = normalized.split(" ").filter((word) => word.length >= 4 && !genericNames.has(word));
    return distinctive.length > 0 && (
      ` ${bankNames} `.includes(` ${normalized} `) ||
      (distinctive[0].length >= 5 && tokens.has(distinctive[0]))
    );
  });

  if (!(matchingReference || (matchingAmount && matchingName))) return [];
  return [
    ...(matchingAmount ? ["Same amount and currency"] : []),
    ...(matchingReference ? ["Invoice or payment reference appears on the movement"] : []),
    ...(matchingName ? ["Supplier or customer name appears on the movement"] : []),
  ];
}
