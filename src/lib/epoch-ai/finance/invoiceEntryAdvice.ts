import type { InvoiceExtraction } from "./invoiceExtraction";

export function invoiceEntryAdvice(draft: InvoiceExtraction) {
  if (!draft.serviceDescription?.trim() || !draft.purpose) return "REVIEW" as const;
  if (draft.purpose === "TOUR_SUPPLIER_SERVICE") return "SUPPLIER_PAYABLE" as const;
  if (draft.documentType === "CREDIT_NOTE" || draft.documentType === "DEPOSIT_INVOICE" || draft.documentType === "PROFORMA" ||
    draft.currency !== "EUR") {
    return "REVIEW_OVERHEAD" as const;
  }
  return "ADDITIONAL_EXPENSE" as const;
}
