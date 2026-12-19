import type { ReviewItem } from "./batchReview";
import type { Sample } from "./prepareImport";

export const labels = {
  invoice: "Supplier invoice",
  proof: "Payment proof",
  statement: "Bank statement",
  credit: "Credit note",
  advance: "Proforma or deposit",
  other: "Supporting document",
  unknown: "Check type",
  duplicate: "Duplicate",
  blocked: "Preview only",
} as const;
export type Kind = keyof typeof labels;
export type Hint = {
  kind: Kind;
  source: string;
  reference?: string;
  invoiceRef?: string;
  pick?: boolean;
};
type Signal = Exclude<Kind, "duplicate" | "blocked">;
function words(text: string) {
  return text
    .slice(0, 8000)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ı/g, "i")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
function signals(text: string): Signal {
  const t = " " + words(text) + " ";
  const bank =
    / (?:statement|statements|account activity|bank movements|bank transactions|bank activity|move all accounts|credit card activity|bank statement|extrato bancario|kontoauszug|ekstre|hesap ozeti|releve de compte|извлечение|выписка) /.test(
      t,
    ) ||
    (/ opening balance /.test(t) && / closing balance /.test(t));
  if (bank) return "statement";
  if (
    / (?:credit notes?|credit memos?|nota de credito|avoir|gutschrift|кредитно известие|refund) /.test(
      t,
    )
  )
    return "credit";
  if (
    / (?:pro ?forma|deposit(?:s)?|down payment|advance payment|авансова фактура) /.test(
      t,
    )
  )
    return "advance";
  if (
    / (?:contract|agreement|quotation|quote|itinerary|passport|boarding pass|purchase order|booking confirmation|sozlesme|договор) /.test(
      t,
    )
  )
    return "other";
  if (
    / (?:receipts?|payment proofs?|proof of payment|proofs of payment|payment confirmation|payment successful|payment advice|payment notification|payment voucher|proof of transfer|transaction summary|remittance advice|funds transfer|transfer confirmation|card slip|bank transfer receipt|transaction receipt|transaction confirmation|recibo|comprovativo|dekont|makbuz|quittung|recu|платежно нареждане|касова бележка) /.test(
      t,
    )
  )
    return "proof";
  if (
    / (?:invoice references?|payment for invoice|paid against invoice|regarding invoice|related invoice|for invoice|invoice list|invoice summary) /.test(
      t,
    )
  )
    return "unknown";
  if (
    / (?:invoices?|facturas?|faturas?|factures?|rechnungen?|rechnung|fattura|фактура|фактури|τιμολογιο) /.test(
      t,
    )
  )
    return "invoice";
  return "unknown";
}
export function pageHint(text: string): Hint {
  const kind = signals(text);
  const refs = new Set(
    Array.from(
      text
        .slice(0, 8000)
        .matchAll(
          /(?:^|\s)(?:invoice|factura|fatura|фактура)\s*(?:number|no\.?|nr\.?|#|№|:)\s*[:#]?\s*([a-z0-9][a-z0-9_\/-]{2,49})(?=\s|$|[,;])/gi,
        ),
      (m) => m[1],
    ),
  );
  const ref = refs.size === 1 ? [...refs][0] : undefined;
  return {
    kind,
    source: "PDF page 1",
    // Very short invoice numbers recur across suppliers. Do not use them for local pairing.
    ...(kind === "invoice" &&
    ref &&
    ref.replace(/[^a-z0-9]/gi, "").length >= 4 &&
    /\d/.test(ref)
      ? { invoiceRef: ref }
      : {}),
    ...(kind === "proof" && ref && /\d/.test(ref) ? { reference: ref } : {}),
  };
}
export function classify(item: ReviewItem, page?: Hint): Hint {
  const { row, reason } = item;
  if (row.status === "duplicate")
    return { kind: "duplicate", source: "Identical file contents" };
  if (row.status !== "ready" || !row.bytes || !row.sha256)
    return { kind: "blocked", source: reason || "Unavailable" };
  const path = row.path.replace(/\.[^.\/]+$/, "");
  const name = signals(path.split("/").pop() || "");
  const folder = signals(path.split("/").slice(0, -1).join(" "));
  const byName = name === "unknown" ? folder : name;
  const signalsFound = [name, folder, page?.kind ?? "unknown"].filter(
    (k) => k !== "unknown",
  );
  if (new Set(signalsFound).size > 1)
    return { kind: "unknown", source: "Conflicting clues · check original" };
  if (page && page.kind !== "unknown")
    return {
      ...page,
      pick: !reason && page.kind === "invoice" && /\.pdf$/i.test(row.path),
    };
  return {
    kind: byName,
    source:
      byName === "unknown"
        ? page?.source || "Check the original"
        : name === "unknown"
          ? "Folder name only"
          : "Filename only",
  };
}
export function draftKind(s: Sample): Kind {
  switch (s.draft.documentType) {
    case "FINAL_INVOICE":
      return "invoice";
    case "CREDIT_NOTE":
      return "credit";
    case "DEPOSIT_INVOICE":
    case "PROFORMA":
      return "advance";
    default:
      return "unknown";
  }
}
export function canChoose(item: ReviewItem, h: Hint) {
  return (
    !item.reason &&
    item.row.status === "ready" &&
    item.row.bytes > 0 &&
    item.row.bytes <= 4194304 &&
    /^[a-f0-9]{64}$/.test(item.row.sha256) &&
    h.kind === "invoice"
  );
}
export function pickInvoices(
  items: ReviewItem[],
  hints: Map<string, Hint>,
  available: (key: string) => boolean,
) {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const i of items) {
    const h = hints.get(i.key);
    if (
      !h?.pick ||
      !canChoose(i, h) ||
      !available(i.key) ||
      seen.has(i.row.sha256)
    )
      continue;
    keys.push(i.key);
    seen.add(i.row.sha256);
    if (keys.length === 5) break;
  }
  return keys;
}

// Keep only transient labels, never extracted page text. Work is sequential and bounded.
export function pageScanner(
  read: (b: Uint8Array<ArrayBuffer>) => Promise<string>,
  now = () => Date.now(),
) {
  const hints = new Map<string, Hint>();
  let pages = 0;
  let elapsed = 0;
  return {
    hints,
    async visit(hash: string, bytes: Uint8Array<ArrayBuffer>) {
      if (hints.has(hash) || bytes.length > 4194304 || bytes.length < 5) return;
      if (pages >= 40 || elapsed >= 12000) {
        hints.set(hash, {
          kind: "unknown",
          source: "Scan limit · check original",
        });
        return;
      }
      if (String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") return;
      const start = now();
      pages++;
      try {
        const text = await read(bytes.slice());
        hints.set(
          hash,
          text.trim()
            ? pageHint(text)
            : { kind: "unknown", source: "No text · check original" },
        );
      } catch {
        hints.set(hash, {
          kind: "unknown",
          source: "PDF unreadable · check original",
        });
      } finally {
        elapsed += Math.max(0, now() - start);
      }
    },
  };
}
