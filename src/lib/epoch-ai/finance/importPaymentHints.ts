import { z } from "zod";
import { comparePaymentEvidence } from "@/lib/accounting/savedDocumentMatching";

export const validReference = (s: string) => s.trim().length <= 150 && /[\p{L}\p{N}]/u.test(s);
export const validDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !s.startsWith("0000-") &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
export const validAmount = (s: string) => /^\d{1,10}(\.\d{1,2})?$/.test(s) && Number(s)>0;

export const paymentInput = z.object({
  supplierName: z.string().trim().min(1).max(200),
  invoiceNumber: z.string().trim().refine(validReference),
  invoiceDate: z.string().refine(validDate),
  invoiceTotal: z.string().refine(validAmount),
  currency: z.string().regex(/^[A-Z]{3}$/),
  documentType: z.literal("FINAL_INVOICE")
}).strict();
export type PaymentInput = z.infer<typeof paymentInput>;
type Movement = {
  id: string; transactionDate: Date; direction: string; amount: { toString(): string };
  currency: string; matchStatus: string; matchedBankTransactionId: string | null;
  reference: string | null; description: string | null;
};
export const span = 366 * 86400000;

// Review hints only. Require corroborating text in addition to amount and currency.
export function movementHints(input: PaymentInput, rows: readonly Movement[]) {
  const date = Date.parse(input.invoiceDate);
  const hits = rows.slice(0,150).flatMap(row => {
    const amount = Number(row.amount.toString());
    if (row.direction !== "OUT" || input.currency !== row.currency ||
        amount !== Number(input.invoiceTotal) || row.matchStatus !== "UNMATCHED" ||
        row.matchedBankTransactionId !== null || Math.abs(date-row.transactionDate.getTime())>span) return [];
    const reasons = comparePaymentEvidence({...row, amount, direction:"OUT"}, {
      direction:"OUT",currency:input.currency,amounts:[amount],references:[input.invoiceNumber],names:[input.supplierName]
    });
    return reasons.length ? [{id:row.id,date:row.transactionDate.toISOString().slice(0,10),reasons}] : [];
  });
  return {limited: rows.length>150 || hits.length>8, hints:hits.slice(0,8)};
}
