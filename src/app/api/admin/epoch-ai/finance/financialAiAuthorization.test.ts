import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { extractSupplierInvoice } from "@/lib/epoch-ai/finance/extractSupplierInvoice";
import { assessFinanceDocument } from "@/lib/epoch-ai/finance/assessFinanceDocument";
import { loadSupplierInvoice } from "@/lib/epoch-ai/finance/loadSupplierInvoice";
import { auditSupplierInvoice } from "@/lib/epoch-ai/finance/supplierInvoiceAudit";
import { loadSavedFinanceDocument } from "@/lib/epoch-ai/finance/financeDocumentInput";
import { POST as draft } from "./supplier-invoice-draft/route";
import { POST as audit } from "./supplier-invoice-audit/analyze/route";
import { POST as review } from "./documents/route";

vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({
  db: { supplierPayable: { findMany: vi.fn() } },
}));
vi.mock("@/lib/security/requireAdminApiAccess", () => ({
  requireAdminApiAccess: vi.fn(),
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(() => ({ allowed: true, retryAfter: 0 })),
}));
vi.mock("@/lib/epoch-ai/aiRateLimit", () => ({
  checkEpochAiRateLimit: vi.fn(async () => ({ allowed: true, retryAfter: 0 })),
}));
vi.mock("@/lib/epoch-ai/finance/extractSupplierInvoice", () => ({
  extractSupplierInvoice: vi.fn(),
  InvoiceExtractionError: class extends Error {},
}));
vi.mock("@/lib/epoch-ai/finance/assessFinanceDocument", () => ({
  assessFinanceDocument: vi.fn(),
}));
vi.mock("@/lib/epoch-ai/finance/loadSupplierInvoice", () => ({
  loadSupplierInvoice: vi.fn(),
}));
vi.mock("@/lib/epoch-ai/finance/supplierInvoiceAudit", () => ({
  auditSupplierInvoice: vi.fn(),
}));
vi.mock("@/lib/epoch-ai/finance/financeDocumentInput", () => ({
  FinanceDocumentInputError: class extends Error {},
  loadSavedFinanceDocument: vi.fn(),
  prepareFinanceDocument: vi.fn(),
  searchSavedFinanceDocuments: vi.fn(),
}));
vi.mock("@/lib/accounting/accountingUploadDuplicate", () => ({
  findLegacyAccountingOriginal: vi.fn(),
  hashFinanceOriginal: vi.fn(),
}));
vi.mock("@/lib/epoch-ai/finance/prepareAccountingDocument", () => ({
  prepareAccountingDocument: vi.fn(),
}));
vi.mock("@/lib/epoch-ai/finance/findDocumentBankCandidates", () => ({
  findDocumentBankCandidates: vi.fn(async () => null),
}));

const origin = "https://www.epochjourneys.com";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("OPENAI_API_KEY", "fictional-test-key");
  vi.stubEnv("NEXTAUTH_URL", origin);
  vi.mocked(requireAdminApiAccess).mockResolvedValue(null);
  vi.mocked(getServerSession).mockResolvedValue({
    user: { id: "fictional-admin" },
  });
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("External financial AI authorization", () => {
  for (const [name, handler] of [
    ["invoice draft", draft],
    ["invoice audit", audit],
    ["finance review", review],
  ] as const) {
    it.each([undefined, "denied"])(
      name + " rejects absent or invalid confirmation: %s",
      async (confirmation) => {
        const headers = new Headers({ origin });

        if (confirmation !== undefined) {
          headers.set("X-Epoch-AI-Authorization", confirmation);
        }

        const request = new Request(origin + "/api/test", {
          method: "POST",
          headers,
          body: "fictional document request",
        });

        const response = await handler(request);

        expect(response.status).toBe(403);
        expect(response.headers.get("cache-control")).toContain("no-store");
        expect(request.bodyUsed).toBe(false);

        expect(extractSupplierInvoice).not.toHaveBeenCalled();
        expect(assessFinanceDocument).not.toHaveBeenCalled();
        expect(loadSupplierInvoice).not.toHaveBeenCalled();
        expect(auditSupplierInvoice).not.toHaveBeenCalled();
        expect(loadSavedFinanceDocument).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
      },
    );
  }

  it("permits a confirmed audit to reach normal invoice validation", async () => {
    vi.mocked(auditSupplierInvoice).mockResolvedValue({} as never);
    vi.mocked(loadSupplierInvoice).mockResolvedValue({
      status: "MISSING",
    } as never);

    const response = await audit(new Request(origin + "/api/test", {
      method: "POST",
      headers: {
        origin,
        "Content-Type": "application/json",
        "X-Epoch-AI-Authorization": "confirmed",
      },
      body: JSON.stringify({ payableId: "fictional-payable" }),
    }));

    expect(response.status).toBe(422);
    expect(loadSupplierInvoice).toHaveBeenCalledWith("fictional-payable");
    expect(extractSupplierInvoice).not.toHaveBeenCalled();
  });

  it("permits confirmed saved document review through the existing workflow", async () => {
    vi.mocked(loadSavedFinanceDocument).mockResolvedValue({
      name: "fictional.txt",
      input: { type: "input_text", text: "Fictional invoice" },
    });

    vi.mocked(assessFinanceDocument).mockResolvedValue({
      module: "statement",
    } as never);

    const form = new FormData();
    form.set("savedDocumentId", "fictional-document");

    const response = await review(new Request(origin + "/api/test", {
      method: "POST",
      headers: {
        origin,
        "X-Epoch-AI-Authorization": "confirmed",
      },
      body: form,
    }));

    expect(response.status).toBe(200);
    expect(loadSavedFinanceDocument).toHaveBeenCalledWith(
      "fictional-document", "fictional-admin",
    );
    expect(assessFinanceDocument).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
});
