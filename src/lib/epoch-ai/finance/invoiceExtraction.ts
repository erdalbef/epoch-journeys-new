import { z } from "zod";

const documentDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}, "Invalid document date.");

const moneySchema = z.string().regex(
  /^\d{1,12}(\.\d{1,2})?$/,
  "Invalid monetary amount."
);

const currencySchema = z.string().regex(
  /^[A-Z]{3}$/,
  "Invalid currency code."
);

export const invoiceExtractionSchema = z.object({
  supplierName: z.string().min(1).max(200).nullable(),
  invoiceNumber: z.string().min(1).max(100).nullable(),
  invoiceDate: documentDate.nullable(),
  dueDate: documentDate.nullable().optional(),
  documentType: z.enum(["PROFORMA", "DEPOSIT_INVOICE", "FINAL_INVOICE", "CREDIT_NOTE"]).nullable().optional(),
  invoiceTotal: moneySchema.nullable(),
  currency: currencySchema.nullable(),
  serviceDescription: z.string().max(2000).nullable(),
  purpose: z.enum(["OFFICE_SOFTWARE", "OTHER_OVERHEAD", "TOUR_SUPPLIER_SERVICE"]).nullable().optional(),
  evidence: z.string().max(2000).nullable(),
}).strict();

export type InvoiceExtraction =
  z.infer<typeof invoiceExtractionSchema>;

export function validateInvoiceExtraction(
  value: unknown
): InvoiceExtraction {
  return invoiceExtractionSchema.parse(value);
}
