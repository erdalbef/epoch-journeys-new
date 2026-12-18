import type { PreviewRow } from "@/lib/epoch-ai/finance/importPreview";

export type BankZipSuggestion = { entryPath: string; month: string; openingBalance: string; closingBalance: string };
const monthPattern = /^(20\d{2}|2100)-(0[1-9]|1[012])$/;
const isRecord = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === "object" && !Array.isArray(x);
const validCents = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && Math.abs(x) <= 999_999_999_999;
const money = (cents: number) => (cents / 100).toFixed(2);
export function suggestedMonthFromFilename(path: string): string {
  const filename = path.split("/").pop() ?? "";
  const matches = Array.from(filename.matchAll(/(?:^|[^\d])((?:20\d{2}|2100)-(?:0[1-9]|1[0-2]))(?=$|[^\d])/g), m => m[1]);
  const unique = Array.from(new Set(matches));
  return unique.length === 1 ? unique[0] : "";
}
export function eligibleBankMovementCandidates(rows: readonly PreviewRow[], maxBytes: number) {
  return rows.filter(row => row.status === "ready" && /\.(csv|xls|xlsx)$/i.test(row.path) && row.bytes > 0 && row.bytes <= maxBytes);
}
// Package values are only suggestions. No claimed approval, import status or
// document verification is taken from a manifest. Match exact entry and SHA-256.
export function bankZipManifestSuggestions(manifests: readonly unknown[], candidates: readonly PreviewRow[]): BankZipSuggestion[] {
  const found = new Map<string, BankZipSuggestion>();
  const conflicting = new Set<string>();
  for (const manifest of manifests) {
    if (!isRecord(manifest)) continue;
    const rows = isRecord(manifest.month) ? [manifest.month] : Array.isArray(manifest.months) && manifest.months.length <= 12 ? manifest.months : [];
    for (const row of rows) {
      if (!isRecord(row)) continue;
      const { path, sha256, month, calculatedOpeningCents, calculatedClosingCents, creditCents, debitCents, count } = row;
      if (typeof path !== "string" || typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256) ||
        typeof month !== "string" || !monthPattern.test(month) || !validCents(calculatedOpeningCents) || !validCents(calculatedClosingCents) ||
        !validCents(creditCents) || creditCents < 0 || !validCents(debitCents) || debitCents < 0 ||
        typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 500 ||
        calculatedOpeningCents + creditCents - debitCents !== calculatedClosingCents) continue;
      if (!candidates.some(candidate => candidate.path === path && candidate.sha256 === sha256)) continue;
      const hint = suggestedMonthFromFilename(path);
      if (hint && hint !== month) continue;
      const suggestion = { entryPath: path, month, openingBalance: money(calculatedOpeningCents), closingBalance: money(calculatedClosingCents) };
      const prior = found.get(path);
      if (prior && JSON.stringify(prior) !== JSON.stringify(suggestion)) conflicting.add(path);
      else found.set(path, suggestion);
    }
  }
  return Array.from(found.values()).filter(value => !conflicting.has(value.entryPath));
}
export function bankZipProposedFields(path: string, suggestions: readonly BankZipSuggestion[], fixedMonth: string) {
  const suggestion = suggestions.find(value => value.entryPath === path);
  const month = fixedMonth || suggestion?.month || suggestedMonthFromFilename(path);
  const useManifest = !!suggestion && suggestion.month === month;
  return { month, openingBalance: useManifest ? suggestion.openingBalance : "", closingBalance: useManifest ? suggestion.closingBalance : "", fromManifest: useManifest };
}
