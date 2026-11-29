import "server-only";

import { buildAccountingPackage } from "./buildAccountingPackage";

export async function prepareAccountantPackages(year: number, month: number) {
  const parts = [1, 2] as const;
  const results = await Promise.allSettled(parts.map(async (part) => ({
    part,
    ...await buildAccountingPackage({ year, month, part, strict: false }),
  })));
  const packages = [];
  const warnings: string[] = [];
  const unavailableFiles: string[] = [];
  for (const [index, result] of results.entries()) {
    const part = parts[index];
    if (result.status === "fulfilled") {
      const compiled = result.value;
      if (compiled.missingFiles.length) {
        warnings.push(`ZIP Part ${part} has ${compiled.missingFiles.length} unavailable file(s). The available contents can still be sent.`);
        unavailableFiles.push(...compiled.missingFiles);
      }
      if (compiled.reconstructedStatements.length) {
        warnings.push(`${compiled.reconstructedStatements.length} bank statement(s) use a CSV reconstructed from imported entries. Check the original statement file.`);
      }
      // Part 1 contains the report summaries even when its source files are unavailable.
      if (part === 1 || compiled.includedFileCount > 0) packages.push(compiled);
    } else if (!(result.reason instanceof Error && result.reason.message === `Accounting ZIP Part ${part} has no documents.`)) {
      console.error("ACCOUNTING_PACKAGE_PART_FAILED", part, result.reason instanceof Error ? result.reason.name : "Unknown");
      warnings.push(`ZIP Part ${part} could not be compiled. Review its documents or retry the review.`);
    }
  }

  return { packages, warnings, unavailableFiles };
}
