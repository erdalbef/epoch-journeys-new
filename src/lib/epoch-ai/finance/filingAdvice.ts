import { cents, company, type FilingInput, type FilingPlan } from "./importFiling";
import { validAmount, validDate, validReference } from "./importPaymentHints";
import type { Checks, Sample } from "./prepareImport";
import type { ReviewItem } from "./batchReview";

export function singleInvoice(items: ReviewItem[], entity: string) {
  const one = items[0];
  return entity.trim() === company &&
    items.length === 1 &&
    one &&
    !one.archive &&
    !one.reason &&
    one.row.status === "ready"
    ? one
    : null;
}

// A linked record is a source for a date suggestion, never a substitute
// for reviewing the original. Deliberately ignore due and bank dates.
export function matchingPayable(d: Sample["draft"], checks?: Checks) {
  const f = checks?.finance,
    c = checks?.crm;
  if (
    !f ||
    !c ||
    f.searchedReference !== d.invoiceNumber?.trim() ||
    !validReference(f.searchedReference) ||
    c.supplierName !== d.supplierName?.trim() ||
    c.truncated ||
    c.candidates.length !== 1 ||
    c.candidates[0].status !== "ACTIVE" ||
    /novotel/i.test(c.supplierName) ||
    f.payables.length !== 1 ||
    f.expenses.length ||
    f.sales.length ||
    Object.values(f.truncated).some(Boolean)
  )
    return null;
  const p = f.payables[0];
  if (
    p.cancelled !== false ||
    p.approvalStatus !== "APPROVED" ||
    p.recordedPaymentStatus === "CANCELLED" ||
    p.supplierNameMatches !== true ||
    p.invoiceNumber !== f.searchedReference ||
    !/^[\w-]{1,100}$/.test(p.id) ||
    p.documentType !== "FINAL_INVOICE" ||
    d.documentType !== "FINAL_INVOICE" ||
    !p.invoiceDate ||
    !validDate(p.invoiceDate) ||
    (d.invoiceDate && p.invoiceDate !== d.invoiceDate) ||
    !p.approvedAmount ||
    !validAmount(p.approvedAmount) ||
    !validAmount(d.invoiceTotal ?? "") ||
    cents(p.approvedAmount) !== cents(d.invoiceTotal) ||
    !p.currency ||
    p.currency !== d.currency
  )
    return null;
  return { id: p.id, date: p.invoiceDate };
}

export function suggestDate(sample: Sample, checks?: Checks) {
  if (sample.original.invoiceDate || sample.draft.invoiceDate) return null;
  const p = matchingPayable(sample.draft, checks);
  if (
    !p ||
    checks?.finance?.documents.some(
      (doc) =>
        doc.supplierPayableId !== p.id ||
        doc.storedFingerprintTagMatches ||
        doc.type !== "SUPPLIER_PAYMENT_PROOF" ||
        !doc.supplierPayablePaymentId,
    )
  )
    return null;
  return p;
}

export function existingOriginal(d: Sample["draft"], checks?: Checks) {
  const p = matchingPayable(d, checks);
  return p &&
    checks?.finance?.documents.some(
      (doc) =>
        doc.supplierPayableId === p.id && doc.type === "SUPPLIER_INVOICE" && !doc.supplierPayablePaymentId,
    )
    ? p.id
    : null;
}

// Stop if the proposal differs from the checks or visible facts. The server
// independently repeats its full set of controls inside the transaction.
export function proposalFits(input: FilingInput, plan: FilingPlan, checks?: Checks) {
  if (plan.coveredPayments > plan.paymentCount) return false;
  if (input.kind === "proof")
    return (
      !!plan.payableId &&
      plan.action === "proof" &&
      !!plan.payment &&
      plan.date === plan.payment.date &&
      (!input.paymentDate || input.paymentDate === plan.date)
    );
  const f = checks?.finance;
  if (
    !f ||
    Object.values(f.truncated).some(Boolean) ||
    f.searchedReference !== input.invoiceNumber ||
    f.expenses.length ||
    f.sales.length ||
    plan.payment ||
    plan.date !== input.date ||
    plan.currency !== input.currency ||
    !validAmount(plan.amount) ||
    cents(input.amount) !== cents(plan.amount)
  )
    return false;
  if (plan.action === "draft")
    return (
      !input.dateFromPayableId &&
      !plan.payableId &&
      !f.payables.length &&
      !f.documents.length &&
      !plan.paymentCount &&
      plan.paid === "0.00" &&
      plan.balance === plan.amount
    );
  return (
    plan.action === "original" &&
    f.payables.length === 1 &&
    f.payables[0].id === plan.payableId &&
    (!input.dateFromPayableId || input.dateFromPayableId === plan.payableId)
  );
}
export function proofText(plan: FilingPlan) {
  if (!plan.paymentCount) return "No payment recorded";
  if (!plan.coveredPayments) return "No payment proof linked";
  if (plan.coveredPayments === plan.paymentCount) return "Payment proof attached";
  return "Proof linked to " + plan.coveredPayments + " of " + plan.paymentCount + " payments";
}
