import { readFile } from "node:fs/promises";
import path from "node:path";

import { readFinanceFile } from "@/lib/storage/finansFileStorage";

export async function readBankStatementOriginal(
  locator: string | null,
  statementId: string,
  year: number,
  month: number,
) {
  if (!locator) return null;
  if (/^https:\/\//i.test(locator)) return readFinanceFile(locator);

  const name = path.basename(locator);
  const legacyName = name.replace(/\s+/g, "-").replace(/[^a-zA-Z0-9._-]/g, "");
  const monthFolder = String(month).padStart(2, "0");
  const publicRoot = path.resolve(process.cwd(), "public");
  const legacyMonth = path.join("uploads", "accounting", String(year), monthFolder);
  const candidates = locator.startsWith("/uploads/accounting/")
    ? [locator.slice(1)]
    : [
        path.join("uploads", "bank-statements", statementId, legacyName),
        path.join("uploads", "bank-statements", legacyName),
        path.join(legacyMonth, name),
        path.join(legacyMonth, "bank-statements", name),
      ];

  for (const candidate of candidates) {
    const absolute = path.resolve(publicRoot, candidate);
    if (!absolute.startsWith(`${publicRoot}${path.sep}uploads${path.sep}`)) continue;
    try {
      return await readFile(absolute);
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || !["ENOENT", "EISDIR"].includes(String(error.code))) throw error;
    }
  }
  return null;
}
