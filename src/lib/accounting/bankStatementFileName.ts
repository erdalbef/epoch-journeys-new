export function bankStatementFileName(locator: string | null) {
  if (!locator) return "";
  const baseName = locator.split(/[\\/]/).pop() ?? "";
  // Finance storage prefixes the source filename with a timestamp and UUID.
  return baseName.replace(/^\d+-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}-/i, "");
}
