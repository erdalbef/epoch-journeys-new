export const MAX_CONVERSION_BYTES = 4 * 1024 * 1024;

export const conversionTargets = {
  pdf: ["docx", "xlsx"],
  docx: ["pdf"],
  xlsx: ["pdf"],
  xls: ["pdf"],
} as const;

export type ConversionSource = keyof typeof conversionTargets;
export type ConversionTarget = "pdf" | "docx" | "xlsx";

export const formatLabels: Record<ConversionTarget, string> = {
  pdf: "PDF",
  docx: "Word (.docx)",
  xlsx: "Excel (.xlsx)",
};

export const conversionMimeTypes: Record<ConversionTarget, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export function isConversionSource(format: string): format is ConversionSource {
  return Object.hasOwn(conversionTargets, format);
}

export function isConversionTarget(source: ConversionSource, target: string): target is ConversionTarget {
  return (conversionTargets[source] as readonly string[]).includes(target);
}

export class DocumentConversionError extends Error {}
