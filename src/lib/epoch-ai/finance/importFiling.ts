import { z } from "zod";
import { validAmount, validDate, validReference } from "./importPaymentHints";

export const filingScope = "EPOCH_OOD_ORIGINAL_V1";
export const company = "Epoch Journeys OOD";
export const lifetime = 5 * 60_000;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const date = z.string().length(10).refine(validDate);
const text = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine((v) => !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v));
const shared = {
  company: z.literal(company),
  file: text(200).refine((n) => !/[\\/:*?"<>|]/.test(n) && /\.(pdf|jpe?g|webp|png)$/i.test(n)),
  sha256: digest,
  bytes: z.number().int().positive().max(4194304),
  invoiceNumber: text(100).refine(validReference),
};
export const filingInput = z.discriminatedUnion("kind", [
  z
    .object({
      ...shared,
      kind: z.literal("invoice"),
      documentType: z.literal("FINAL_INVOICE"),
      supplier: text(200),
      date,
      dateFromPayableId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/).optional(),
      due: z.union([date, z.literal("")]),
      amount: z.string().max(13).refine(validAmount),
      currency: z.string().regex(/^[A-Z]{3}$/),
      purpose: z.enum(["OFFICE_SOFTWARE", "OTHER_OVERHEAD", "TOUR_SUPPLIER_SERVICE", ""]),
      service: z.string().trim().max(2000),
      corrections: z
        .array(
          z.enum([
            "invoiceDate",
            "dueDate",
            "supplierName",
            "invoiceNumber",
            "invoiceTotal",
            "currency",
            "documentType",
            "purpose",
            "serviceDescription",
          ]),
        )
        .max(9),
    })
    .strict(),
  z.object({ ...shared, kind: z.literal("proof"), paymentDate: z.union([date, z.literal("")]) }).strict(),
]);
export type FilingInput = z.infer<typeof filingInput>;
const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
export const filingPlan = z
  .object({
    scope: z.literal(filingScope),
    action: z.enum(["draft", "original", "proof"]),
    payableId: id.nullable(),
    reference: z.string(),
    supplier: z.string(),
    service: z.string(),
    date,
    currency: z.string(),
    amount: z.string(),
    paymentCount: z.number().int().min(0).max(50),
    coveredPayments: z.number().int().min(0).max(50),
    credit: z.string(),
    paymentStatus: z.string(),
    paid: z.string(),
    balance: z.string(),
    payment: z
      .object({ id, date, amount: z.string(), method: z.string(), reference: z.string() })
      .strict()
      .nullable(),
    issued: z.number().int().positive(),
    seal: digest,
  })
  .strict();
export type FilingPlan = z.infer<typeof filingPlan>;
export const filingApproval = z
  .object({ input: filingInput, plan: filingPlan, confirmed: z.literal(true) })
  .strict();
export const filingResult = z
  .object({ action: z.enum(["draft", "original", "proof"]), payableId: id, documentId: id, sha256: digest })
  .strict();
export function keyRef(s: string) {
  return s
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}
export function cents(s: string) {
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) throw Error("Invalid decimal");
  const [w, d = ""] = s.split(".");
  return Number(w) * 100 + Number(d.padEnd(2, "0"));
}
export const verbs = {
  draft: "Create unpaid draft and file invoice",
  original: "Attach missing invoice",
  proof: "Attach payment proof",
};
