import { afterEach, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth";
import { db } from "@/lib/db";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { POST } from "./route";

vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ db: { supplierPayable: { findMany: vi.fn() } } }));
vi.mock("@/lib/security/requireAdminApiAccess", () => ({ requireAdminApiAccess: vi.fn() }));

const extraction = {
  supplierName: "Sample Supplier", invoiceNumber: "INV-202",
  invoiceDate: "2026-11-10", dueDate: "2026-12-10",
  documentType: "FINAL_INVOICE", invoiceTotal: "202.00", currency: "EUR",
  serviceDescription: "Coach transfer", evidence: "Page 1, Total due",
};

function upload() {
  const form = new FormData();
  form.set("file", new File(["%PDF-1.7 synthetic fixture"], "invoice.pdf", { type: "application/pdf" }));
  return new Request("http://localhost:3000/api/admin/epoch-ai/finance/supplier-invoice-draft", {
    method: "POST", body: form, headers: { origin: "http://localhost:3000" },
  });
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("supplier invoice draft extraction", () => {
  it("requires admin access before a document can be sent for extraction", async () => {
    vi.mocked(requireAdminApiAccess).mockResolvedValueOnce(Response.json({}, { status: 401 }) as never);
    const provider = vi.fn();
    vi.stubGlobal("fetch", provider);

    expect((await POST(upload())).status).toBe(401);
    expect(provider).not.toHaveBeenCalled();
  });

  it("extracts a reviewable draft and returns a possible duplicate without creating a payable", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test");
    vi.mocked(requireAdminApiAccess).mockResolvedValueOnce(null);
    vi.mocked(getServerSession).mockResolvedValueOnce({ user: { id: "test-admin" } });
    const existing = { id: "existing-payable", title: "Coach transfer" };
    vi.mocked(db.supplierPayable.findMany).mockResolvedValueOnce([existing] as never);
    const provider = vi.fn().mockResolvedValueOnce(Response.json({ output_text: JSON.stringify(extraction) }));
    vi.stubGlobal("fetch", provider);

    const response = await POST(upload());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ draft: extraction, possibleDuplicates: [existing] });
    const providerRequest = JSON.parse(provider.mock.calls[0][1].body);
    expect(providerRequest.store).toBe(false);
    expect(providerRequest.input[0].content).toEqual([
      { type: "input_file", filename: "invoice.pdf", file_data: expect.stringMatching(/^data:application\/pdf;base64,/) },
    ]);
  });
});
