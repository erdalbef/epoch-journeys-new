import { describe, expect, it } from "vitest";
import { readInvoiceDraftResponse } from "./readInvoiceDraftResponse";

describe("readInvoiceDraftResponse", () => {
  it.each([200, 404, 500])("reports the HTTP status when the server returns HTML (%i)", async (status) => {
    const response = new Response("<!DOCTYPE html><title>Server page</title>", {
      status,
      headers: { "Content-Type": "text/html" },
    });
    await expect(readInvoiceDraftResponse(response)).rejects.toThrow(`HTTP ${status}`);
  });

  it("handles an Admin sign-in redirect before parsing the response", async () => {
    const response = new Response("<!DOCTYPE html>");
    Object.defineProperty(response, "redirected", { value: true });
    await expect(readInvoiceDraftResponse(response)).rejects.toThrow("invoice request was redirected");
  });

  it("preserves the server's JSON error", async () => {
    const response = Response.json({ error: "Invalid request origin." }, { status: 403 });
    await expect(readInvoiceDraftResponse(response)).rejects.toThrow("Invalid request origin.");
  });

  it("returns a successful invoice draft with duplicate matches", async () => {
    const draft = {
      supplierName: "Sample Supplier", invoiceNumber: "INV-1",
      invoiceDate: null, dueDate: null, documentType: null, invoiceTotal: "50.00",
      currency: "EUR", serviceDescription: null, evidence: "Total due",
    };
    const possibleDuplicates = [{ id: "p1", title: "Prior draft" }];
    await expect(readInvoiceDraftResponse(Response.json({ draft, possibleDuplicates })))
      .resolves.toEqual({ draft, possibleDuplicates });
  });
});
