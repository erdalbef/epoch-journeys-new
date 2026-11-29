import type { InvoiceExtraction } from "./invoiceExtraction";

type InvoiceDraft = {
  draft: InvoiceExtraction;
  possibleDuplicates: { id: string; title: string }[];
};

export async function readInvoiceDraftResponse(response: Response): Promise<InvoiceDraft> {
  if (response.redirected) {
    throw new Error("The invoice request was redirected. Refresh the Admin page and try again.");
  }

  const contentType = response.headers.get("content-type");
  const data = contentType?.toLowerCase().includes("application/json")
    ? await response.json().catch(() => null) as
      (Partial<InvoiceDraft> & { error?: string; message?: string }) | null
    : null;

  if (response.ok && data?.draft && typeof data.draft === "object") {
    return {
      draft: data.draft,
      possibleDuplicates: Array.isArray(data.possibleDuplicates) ? data.possibleDuplicates : [],
    };
  }
  if (!response.ok) {
    if (typeof data?.error === "string" && data.error) throw new Error(data.error);
    if (typeof data?.message === "string" && data.message) throw new Error(data.message);
    if (response.status === 401 || response.status === 403) {
      throw new Error(`Admin access could not be verified (HTTP ${response.status}). Refresh the Admin page and try again.`);
    }
    if (response.status === 413) {
      throw new Error("The server rejected the upload (HTTP 413). Select a smaller invoice file.");
    }
    if (response.status === 504) {
      throw new Error("The invoice request timed out (HTTP 504). Retry or enter the invoice details manually.");
    }
  }
  throw new Error(`Epoch AI could not return an invoice draft (HTTP ${response.status}). Refresh the Admin page and try again.`);
}
