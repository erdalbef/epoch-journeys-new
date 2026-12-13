import { afterEach, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth";
import { db } from "@/lib/db";
import { MAX_INVOICE_DRAFT_BYTES } from "@/lib/epoch-ai/finance/invoiceDocument";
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

function upload(file = new File(["%PDF-1.7 synthetic fixture"], "invoice.pdf", { type: "application/pdf" })) {
  const form = new FormData();
  form.set("file", file);
  return new Request("http://localhost:3000/api/admin/epoch-ai/finance/supplier-invoice-draft", {
    method: "POST", body: form, headers: { origin: "http://localhost:3000", "X-Epoch-AI-Authorization": "confirmed" },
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

  it.each([
    { name: "invoice.jpg", mimeType: "image/jpeg", signature: "ffd8ff" },
    { name: "invoice.png", mimeType: "image/png", signature: "89504e470d0a1a0a" },
    { name: "invoice.WEBP", mimeType: "image/webp", signature: "524946460000000057454250", uploadType: "application/octet-stream" },
  ])("extracts a reviewable draft from $name", async ({ name, mimeType, signature, uploadType }) => {
    vi.stubEnv("OPENAI_API_KEY", "test");
    vi.mocked(requireAdminApiAccess).mockResolvedValueOnce(null);
    vi.mocked(getServerSession).mockResolvedValueOnce({ user: { id: name } });
    vi.mocked(db.supplierPayable.findMany).mockResolvedValueOnce([]);
    const provider = vi.fn().mockResolvedValueOnce(Response.json({ output_text: JSON.stringify(extraction) }));
    vi.stubGlobal("fetch", provider);

    const bytes = Buffer.from(signature, "hex");
    const response = await POST(upload(new File([bytes], name, { type: uploadType ?? mimeType })));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ draft: extraction, possibleDuplicates: [] });
    const providerRequest = JSON.parse(provider.mock.calls[0][1].body);
    expect(providerRequest.input[0].content).toEqual([
      { type: "input_image", image_url: `data:${mimeType};base64,${bytes.toString("base64")}`, detail: "high" },
    ]);
  });

  it.each([
    { file: new File(["not a PNG"], "invoice.png", { type: "image/png" }), status: 400 },
    { file: new File([new Uint8Array(MAX_INVOICE_DRAFT_BYTES + 1)], "invoice.jpg", { type: "image/jpeg" }), status: 413 },
  ])("rejects an invalid upload with HTTP $status before contacting OpenAI", async ({ file, status }) => {
    vi.mocked(requireAdminApiAccess).mockResolvedValueOnce(null);
    vi.mocked(getServerSession).mockResolvedValueOnce({ user: { id: `invalid-invoice-${status}` } });
    const provider = vi.fn();
    vi.stubGlobal("fetch", provider);

    expect((await POST(upload(file))).status).toBe(status);
    expect(provider).not.toHaveBeenCalled();
  });
});
