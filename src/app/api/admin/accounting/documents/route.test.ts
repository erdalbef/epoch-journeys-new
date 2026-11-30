import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  findRecorded: vi.fn(), findLegacy: vi.fn(), findSource: vi.fn(),
  create: vi.fn(), upload: vi.fn(), cleanup: vi.fn(), upsert: vi.fn(), query: vi.fn(),
  admin: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: async () => ({ user: { id: "admin-1", role: "ADMIN" } }) }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/security/requireAdminApiAccess", () => ({ requireAdminApiAccess: mocks.admin }));
vi.mock("@/lib/epoch-ai/trustedOrigin", () => ({ isTrustedEpochAiOrigin: () => true }));
vi.mock("@/lib/epoch-ai/finance/prepareAccountingDocument", () => ({ findRelatedAccountingSource: mocks.findSource }));
vi.mock("@/lib/accounting/accountingUploadDuplicate", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/accounting/accountingUploadDuplicate")>(),
  findRecordedAccountingUpload: mocks.findRecorded,
  findLegacyAccountingOriginal: mocks.findLegacy,
}));
vi.mock("@/lib/storage/finansFileStorage", () => ({ saveFinanceFile: mocks.upload, deleteFinanceFile: mocks.cleanup }));
vi.mock("@/lib/db", () => ({ db: {
  accountingPeriod: { upsert: mocks.upsert },
  financeDocument: { create: mocks.create },
  $transaction: (work: (tx: unknown) => unknown) => work({
    $queryRaw: mocks.query, financeDocument: { create: mocks.create },
  }),
} }));

function request(assisted = true) {
  const form = new FormData();
  const fields = {
    year: "2026", month: "9", title: "Hotel invoice",
    accountingCategory: "EXPENSES_PURCHASES", type: "SUPPLIER_INVOICE",
    referenceNumber: "Invoice No. 429830", documentDate: "2026-09-07", supplierId: "supplier-1",
  };
  Object.entries(fields).forEach(([key, value]) => form.set(key, value));
  if (assisted) form.set("epochAiApproval", "ADD_ACCOUNTING_DOCUMENT");
  form.set("file", new File(["%PDF-fixture"], "FINAL INVOICE.pdf", { type: "application/pdf" }));
  return new Request("https://app.test/api/admin/accounting/documents", { method: "POST", body: form });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.admin.mockResolvedValue(null);
  mocks.findRecorded.mockResolvedValue(null);
  mocks.findLegacy.mockResolvedValue(null);
  mocks.findSource.mockResolvedValue(null);
  mocks.query.mockResolvedValue([{ status: "OPEN" }]);
  mocks.upsert.mockResolvedValue({ id: "period-1", status: "OPEN" });
  mocks.create.mockResolvedValue({ id: "created-1" });
  mocks.upload.mockResolvedValue({
    originalFileName: "FINAL INVOICE.pdf", storedFileName: "stored.pdf", storagePath: "/uploads/stored.pdf",
    mimeType: "application/pdf", fileSize: 12,
  });
  mocks.cleanup.mockResolvedValue(undefined);
});

describe("approved Accounting uploads", () => {
  const existing = { label: "Saved invoice", href: "/api/admin/finance/documents/old/download" };

  it("returns the existing original before uploading any bytes", async () => {
    mocks.findRecorded.mockResolvedValue(existing);
    const response = await POST(request());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ duplicate: existing });
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("normalizes the reference and links an existing payable when adding its first file", async () => {
    mocks.findSource.mockResolvedValue({ id: "payable-1", isPayable: true, attachment: null });
    const response = await POST(request());
    expect(response.status).toBe(201);
    expect(mocks.findRecorded).toHaveBeenCalledTimes(2);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      referenceNumber: "429830", supplierPayableId: "payable-1", accountingPeriodId: "period-1", uploadedById: "admin-1",
    }) }));
    expect(mocks.cleanup).not.toHaveBeenCalled();
  });

  it("discards the staged file when a duplicate appears during an approved save", async () => {
    mocks.findRecorded.mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
    const response = await POST(request());
    expect(response.status).toBe(409);
    expect(mocks.cleanup).toHaveBeenCalledWith("/uploads/stored.pdf");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("preserves the redirect and existing reference handling in manual uploads", async () => {
    const response = await POST(request(false));
    expect(response.status).toBe(303);
    expect(mocks.findRecorded).not.toHaveBeenCalled();
    expect(mocks.create).toHaveBeenCalledWith({ data: expect.objectContaining({ referenceNumber: "Invoice No. 429830" }) });
  });
});
