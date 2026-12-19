import type { ReviewItem } from "./batchReview";
import type { Hint } from "./mixedBatch";
import type { Checks, Sample, proposal } from "./prepareImport";
import { keyRef } from "./importFiling";
import { validAmount, validDate, validReference } from "./importPaymentHints";
import { existingOriginal, matchingPayable } from "./filingAdvice";

export type BatchRow = {
  item: ReviewItem;
  hint: Hint;
  saved?: Sample;
  filed?: string;
  repeat: boolean;
  decision?: ReturnType<typeof proposal>;
  checks?: Checks;
};
type Clue = { reference: string; peer?: string; warning?: string };
const exact = (value?: string) => {
  const ref = value?.trim() || "";
  return /^[A-Za-z0-9][A-Za-z0-9_/-]{2,49}$/.test(ref) && /\d/.test(ref)
    ? ref
    : "";
};

// Compare across the whole batch before filtering. Broader normalized keys
// can veto an ambiguous pairing but never establish one.
export function evidenceClues(rows: readonly BatchRow[]) {
  const groups = new Map<string, Array<{ row: BatchRow; ref: string }>>();
  const clues = new Map<string, Clue>();
  const conflicts = new Set<string>();
  for (const row of rows) {
    const { item, hint, saved } = row;
    if (
      item.reason ||
      item.row.status !== "ready" ||
      !["invoice", "proof"].includes(hint.kind)
    )
      continue;
    const invoice = hint.kind === "invoice";
    const page = invoice ? hint.invoiceRef : hint.reference;
    const raw = invoice && saved ? saved.draft.invoiceNumber : page;
    const ref = exact(raw);
    const key = keyRef(raw || "");
    if (row.filed) {
      if (key) conflicts.add(key);
      if (page) conflicts.add(keyRef(page));
      continue;
    }
    if (invoice && saved && page && page !== raw?.trim()) {
      conflicts.add(keyRef(page));
      conflicts.add(key);
      clues.set(item.key, {
        reference: page,
        warning:
          "The draft reference differs from page 1. Verify the original.",
      });
      continue;
    }
    if (key.length < 4) continue;
    if (
      !ref ||
      row.repeat ||
      (saved && (!invoice || saved.draft.documentType !== "FINAL_INVOICE"))
    )
      conflicts.add(key);
    const list = groups.get(key) ?? [];
    list.push({ row, ref });
    groups.set(key, list);
  }
  for (const [key, group] of groups) {
    const invoices = group.filter((x) => x.row.hint.kind === "invoice");
    const proofs = group.filter((x) => x.row.hint.kind === "proof");
    if (!proofs.length && invoices.length < 2 && !conflicts.has(key)) continue;
    if (group.length === 1 && (!conflicts.has(key) || !group[0].row.repeat))
      continue;
    const unique =
      !conflicts.has(key) &&
      invoices.length === 1 &&
      proofs.length === 1 &&
      invoices[0].ref === proofs[0].ref;
    for (const { row, ref } of group) {
      if (!ref) continue;
      if (!unique)
        clues.set(row.item.key, {
          reference: ref,
          warning:
            "Similar or repeated references. Compare the documents individually.",
        });
      else {
        const peer = (row.hint.kind === "invoice" ? proofs[0] : invoices[0]).row
          .item;
        clues.set(row.item.key, {
          reference: ref,
          peer: (peer.archive ? peer.row.source + " / " : "") + peer.row.path,
        });
      }
    }
  }
  return clues;
}

export function supplierSummary(s: Sample, c?: Checks) {
  const crm = c?.crm;
  if (
    !crm ||
    !s.draft.supplierName?.trim() ||
    crm.supplierName !== s.draft.supplierName.trim()
  )
    return "Refresh the supplier search.";
  if (crm.truncated || crm.candidates.length > 1)
    return "Several or incomplete CRM results. Compare supplier identities.";
  if (!crm.candidates.length)
    return "No exact CRM name. Check the legal name before adding a supplier.";
  const a = crm.candidates[0];
  return (
    "CRM candidate · " +
    a.name +
    " · " +
    a.status +
    " · " +
    a.registeredContractCount +
    (a.registeredContractCount === 1
      ? " contract on file. Verify identity."
      : " contracts on file. Verify identity.")
  );
}
export function bankSummary(c?: Checks) {
  const b = c?.bank;
  if (!b?.available)
    return "Bank check unavailable. Review payment evidence separately.";
  if (b.limited || b.hints.length > 1)
    return "Multiple or incomplete bank results. Leave for admin review.";
  return b.hints.length
    ? "Possible bank movement on " + b.hints[0].date + ". Payment unverified."
    : "No bank candidate found. Payment unverified.";
}

// Guidance only. The filing route remains the sole authority for the action.
export function invoiceAdvice(row: BatchRow, clue?: Clue) {
  const { saved, checks: c, decision } = row;
  if (!saved || row.filed || row.item.reason || row.hint.kind !== "invoice")
    return;
  const d = saved.draft,
    crm = c?.crm,
    f = c?.finance;
  const hold = (action: string) => ({ attention: true, action });
  if (row.repeat) return hold("Repeated invoice number. Compare in All tools.");
  if (
    /novotel/i.test(d.supplierName || "") ||
    /novotel/i.test(saved.original.supplierName || "")
  )
    return hold("Disputed supplier. Keep for separate review.");
  if (clue?.warning) return hold(clue.warning);
  if (
    !d.supplierName?.trim() ||
    !validReference(d.invoiceNumber || "") ||
    d.documentType !== "FINAL_INVOICE" ||
    !validAmount(d.invoiceTotal || "") ||
    !/^[A-Z]{3}$/.test(d.currency || "") ||
    (d.dueDate && !validDate(d.dueDate))
  )
    return hold("Check the invoice details against the original.");
  if (
    !crm ||
    !f ||
    crm.supplierName !== d.supplierName.trim() ||
    f.searchedReference !== d.invoiceNumber.trim()
  )
    return hold("Open the invoice to refresh the supplier and record checks.");
  if (
    crm.truncated ||
    crm.candidates.length !== 1 ||
    crm.candidates[0].status !== "ACTIVE"
  )
    return hold("Resolve supplier identity before filing.");
  if (Object.values(f.truncated).some(Boolean))
    return hold("Financial results are incomplete. Compare records first.");
  if (existingOriginal(d, c))
    return hold("An original is already attached. Compare the saved invoice.");
  if (matchingPayable(d, c))
    return hold(
      "Existing payable found. Check whether the original is missing.",
    );
  if (
    saved.duplicates.length ||
    f.expenses.length ||
    f.payables.length ||
    f.sales.length ||
    f.documents.length
  )
    return hold("Possible existing record. Compare before filing.");
  if (
    !validDate(d.invoiceDate || "") ||
    (d.dueDate && d.dueDate < d.invoiceDate)
  )
    return hold("Verify invoice and due dates.");
  if (!decision || decision.state === "held")
    return hold(decision?.next || "Refresh checks before continuing.");
  // A missing original on an existing payable is handled above. For new
  // drafts, mirror the purpose limits in the server's filing review.
  if (d.purpose === "TOUR_SUPPLIER_SERVICE")
    return hold("Review the tour service and any required contract in Supplier Payables.");
  if (d.purpose !== "OFFICE_SOFTWARE" && d.purpose !== "OTHER_OVERHEAD")
    return hold("Open Edit details and check Expense purpose against the invoice.");
  if (!c.bank?.available || c.bank.limited || c.bank.hints.length > 1)
    return hold("Check the payment evidence separately before proceeding.");
  return {
    attention: false,
    action: "Review for an unpaid Supplier Payables draft.",
  };
}
