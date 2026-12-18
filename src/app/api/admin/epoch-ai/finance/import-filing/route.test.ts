import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { POST } from "./route";
import { company, filingScope, type FilingPlan } from "@/lib/epoch-ai/finance/importFiling";
const m = vi.hoisted(() => ({
  access: vi.fn(),
  session: vi.fn(),
  limit: vi.fn(),
  get: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
  records: vi.fn(),
  tx: {
    user: { findUnique: vi.fn() },
    supplier: { findMany: vi.fn() },
    supplierService: { findMany: vi.fn() },
    financeDocument: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
    },
    supplierContract: { findFirst: vi.fn() },
    accountingPeriod: { findUnique: vi.fn() },
    expense: { findMany: vi.fn() },
    salesDocument: { findMany: vi.fn() },
    supplierPayable: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
  },
  run: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { ...m.tx, $transaction: m.run } }));
vi.mock("next-auth", () => ({ getServerSession: m.session }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: m.limit }));
vi.mock("@/lib/security/requireAdminApiAccess", () => ({ requireAdminApiAccess: m.access }));
vi.mock("@/lib/epoch-ai/finance/existingFinancialRecords", () => ({
  findExistingFinancialRecords: m.records,
}));
vi.mock("@/lib/storage/finansFileStorage", () => ({
  saveFinanceFile: m.put,
  readFinanceFile: m.get,
  deleteFinanceFile: m.del,
}));
const bytes = "%PDF-1.7\nfictional data for tests only";
const source = {
  company,
  file: "sample.pdf",
  sha256: createHash("sha256").update(bytes).digest("hex"),
  bytes: bytes.length,
  invoiceNumber: "TEST-123",
};
const inv = {
  ...source,
  kind: "invoice",
  documentType: "FINAL_INVOICE",
  supplier: "Fixture Software",
  date: "2026-12-18",
  due: "2026-12-18",
  amount: "19.99",
  currency: "EUR",
  purpose: "OFFICE_SOFTWARE",
  service: "Subscription",
  corrections: ["invoiceDate"],
};
const proof = { ...source, kind: "proof", paymentDate: "" };
const site = "https://www.epochjourneys.com";
const headers = { origin: site, "sec-fetch-site": "same-origin" };
const preview = (input: object = inv, extra: Record<string, string> = {}) =>
  POST(
    new Request(site + "/api/admin/epoch-ai/finance/import-filing", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json", ...extra },
      body: JSON.stringify(input),
    }),
  );
async function plan(x: object = inv): Promise<FilingPlan> {
  const r = await preview(x);
  const b = await r.json();
  expect(b.error).toBeUndefined();
  expect(r.status).toBe(200);
  expect(b.writes).toBe(false);
  return b.plan;
}
function apply(plan: FilingPlan, input: object = inv, body = bytes, confirmed = true, auth = filingScope) {
  const data = new FormData();
  data.append("approval", JSON.stringify({ input, plan, confirmed }));
  data.append("file", new File([body], source.file, { type: "application/pdf" }));
  return POST(
    new Request(site + "/api/admin/epoch-ai/finance/import-filing", {
      method: "POST",
      headers: { ...headers, "X-Epoch-Filing": auth },
      body: data,
    }),
  );
}
const payment = {
  id: "tx1",
  paymentDate: new Date("2026-12-19"),
  currency: "EUR",
  amount: "19.99",
  method: "CREDIT_CARD",
  documents: [],
};
const payable = {
  id: "pay1",
  supplierId: "supplier",
  serviceId: "svc",
  supplierInvoiceNumber: inv.invoiceNumber,
  internalReference: "SP-FIXTURE",
  documentType: inv.documentType,
  invoiceDate: new Date(inv.date),
  dueDate: new Date(inv.due),
  approvalStatus: "APPROVED",
  paymentStatus: "PAID",
  amountPaid: "19.99",
  balance: "0",
  approvedAmount: "19.99",
  creditAmount: "0",
  currency: "EUR",
  payments: [payment],
};
const empty = {
  payables: [],
  documents: [],
  sales: [],
  expenses: [],
  truncated: { payables: false, documents: false, expenses: false, sales: false },
};
const t = m.tx;
function existing(overrides: object = {}) {
  m.records.mockResolvedValue({ ...empty, payables: [{ id: "pay1" }] });
  t.supplierPayable.findMany.mockResolvedValue([payable]);
  t.supplierPayable.findUnique.mockResolvedValue({ ...payable, ...overrides });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXTAUTH_SECRET", "fictional-test-value-not-a-real-secret");
  vi.stubEnv("VERCEL_OIDC_TOKEN", "fixture");
  m.access.mockResolvedValue(null);
  m.session.mockResolvedValue({ user: { id: "admin", role: "ADMIN" } });
  m.limit.mockReturnValue({ allowed: true });
  m.records.mockResolvedValue(empty);
  t.user.findUnique.mockResolvedValue({ role: "ADMIN", status: "ACTIVE" });
  t.supplier.findMany.mockResolvedValue([{ name: inv.supplier, id: "supplier", status: "ACTIVE" }]);
  t.supplierService.findMany.mockResolvedValue([{ type: "OTHER", id: "svc", name: "Subscription" }]);
  t.financeDocument.findFirst.mockImplementation(({ where }) => (where.id ? { id: where.id } : null));
  t.financeDocument.findMany.mockResolvedValue([]);
  t.financeDocument.create.mockResolvedValue({ id: "doc" });
  t.supplierContract.findFirst.mockResolvedValue(null);
  t.accountingPeriod.findUnique.mockResolvedValue({ id: "dec", status: "OPEN" });
  t.expense.findMany.mockResolvedValue([]);
  t.salesDocument.findMany.mockResolvedValue([]);
  t.supplierPayable.findMany.mockResolvedValue([]);
  t.supplierPayable.findFirst.mockResolvedValue(null);
  t.supplierPayable.create.mockResolvedValue({ id: "new1" });
  m.run.mockImplementation((fn) => fn(t));
  m.put.mockImplementation(({ file, safeFileName }) => ({
    originalFileName: file.name,
    fileSize: file.size,
    mimeType: file.type,
    storedFileName: safeFileName,
    storagePath: "https://demo.private.blob.vercel-storage.com/accounting/test",
  }));
  m.get.mockResolvedValue(Buffer.from(bytes));
});
afterEach(() => {
  vi.unstubAllEnvs();
});
describe("Supplier filing", () => {
  it("preview requires neither contract nor bank movement and never uploads", async () => {
    expect((await plan()).action).toBe("draft");
    expect(m.put).not.toHaveBeenCalled();
    expect(m.run).not.toHaveBeenCalled();
  });
  it("creates exactly one unpaid draft and one linked original in a serializable transaction", async () => {
    const p = await plan();
    expect((await apply(p)).status).toBe(201);
    expect(t.supplierPayable.create).toHaveBeenCalledTimes(1);
    expect(t.financeDocument.create).toHaveBeenCalledTimes(1);
    expect(t.supplierPayable.create.mock.calls[0][0].data).toMatchObject({
      approvalStatus: "DRAFT",
      paymentStatus: "UNPAID",
      balance: "19.99",
      amountPaid: 0,
    });
    const data = t.financeDocument.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      supplierPayableId: "new1",
      type: "SUPPLIER_INVOICE",
      uploadedById: "admin",
      accountingPeriodId: "dec",
    });
    expect(JSON.parse(data.notes)).toMatchObject({ original: inv.sha256, corrections: ["invoiceDate"] });
    expect(m.run.mock.calls[0][1].isolationLevel).toBe("Serializable");
    t.financeDocument.findFirst.mockResolvedValue({ id: "doc" });
    expect((await apply(p)).status).toBe(409);
    expect(m.put).toHaveBeenCalledTimes(1);
  });
  it("adds the missing invoice to an already paid payable with proof", async () => {
    existing();
    t.financeDocument.findMany.mockResolvedValue([
      { type: "SUPPLIER_PAYMENT_PROOF", supplierPayableId: "pay1", supplierPayablePaymentId: "tx1" },
    ]);
    const a = await plan();
    expect(a).toMatchObject({ action: "original", balance: "0.00", paid: "19.99" });
    expect((await apply(a)).status).toBe(201);
    expect(t.supplierPayable.create).not.toHaveBeenCalled();
    expect(t.financeDocument.create.mock.calls[0][0].data).toMatchObject({
      supplierPayableId: "pay1",
      supplierPayablePaymentId: null,
      type: "SUPPLIER_INVOICE",
    });
  });
  it("attaches only proof to an existing payment using the payment date", async () => {
    existing();
    const a = await plan(proof);
    expect(a.action).toBe("proof");
    expect((await apply(a, proof)).status).toBe(201);
    expect(t.supplierPayable.create).not.toHaveBeenCalled();
    expect(t.financeDocument.create.mock.calls[0][0].data).toMatchObject({
      supplierPayableId: "pay1",
      supplierPayablePaymentId: "tx1",
      type: "SUPPLIER_PAYMENT_PROOF",
      documentDate: new Date("2026-12-19T12:00:00Z"),
    });
  });
  it("requires disambiguation for partial payments", async () => {
    existing({
      payments: [
        { ...payment, amount: "10" },
        { ...payment, amount: "9.99", id: "tx2", paymentDate: new Date("2026-12-23") },
      ],
    });
    expect((await preview(proof)).status).toBe(409);
    expect((await plan({ ...proof, paymentDate: "2026-12-23" })).payment?.id).toBe("tx2");
  });
  it("blocks already attached proof", async () => {
    existing({ payments: [{ ...payment, documents: [{ id: "old" }] }] });
    expect((await preview(proof)).status).toBe(409);
  });
  it("does not invent a payment when evidence arrives first", async () => {
    expect((await preview(proof)).status).toBe(409);
    expect(m.run).not.toHaveBeenCalled();
  });
  it("rejects wrong origin and cross-site requests", async () => {
    expect((await preview(inv, { origin: "https://invalid.example" })).status).toBe(403);
    expect((await preview(inv, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  });
  it("honors access and rate checks", async () => {
    m.access.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect((await preview()).status).toBe(401);
    m.limit.mockReturnValue({ allowed: false });
    expect((await preview()).status).toBe(429);
  });
  it("rejects an internal receipt as authority", async () => {
    expect((await apply(await plan(), inv, bytes, true, "INTERNAL_FILING_PLAN_ONLY_V1")).status).toBe(403);
    expect(m.put).not.toHaveBeenCalled();
  });
  it("requires confirmation", async () => {
    expect((await apply(await plan(), inv, bytes, false)).status).toBe(409);
    expect(m.put).not.toHaveBeenCalled();
  });
  it("rejects a different actor", async () => {
    const a = await plan();
    m.session.mockResolvedValue({ user: { id: "other", role: "ADMIN" } });
    expect((await apply(a)).status).toBe(409);
    expect(m.put).not.toHaveBeenCalled();
  });
  it("rejects expired proposals", async () => {
    const a = await plan();
    expect((await apply({ ...a, issued: Date.now() - 400000 })).status).toBe(409);
  });
  it("rejects changed terms and changed original", async () => {
    const a = await plan();
    expect((await apply(a, { ...inv, amount: "20.99" })).status).toBe(409);
    expect((await apply(a, inv, bytes.replace("1.7", "1.5"))).status).toBe(409);
    expect(m.put).not.toHaveBeenCalled();
  });
  it("rejects disguised content even with its own digest", async () => {
    const b = bytes.replace("%PDF-", "wrong");
    const x = { ...inv, sha256: createHash("sha256").update(b).digest("hex") };
    expect((await apply(await plan(x), x, b)).status).toBe(409);
  });
  it("refuses missing or locked accounting periods", async () => {
    t.accountingPeriod.findUnique.mockResolvedValueOnce(null).mockResolvedValue({ status: "CLOSED" });
    expect((await preview()).status).toBe(409);
    expect((await preview()).status).toBe(409);
  });
  it("holds duplicate invoice numbers after formatting changes", async () => {
    t.supplierPayable.findMany.mockResolvedValue([{ id: "p", supplierInvoiceNumber: "test / 123" }]);
    expect((await preview()).status).toBe(409);
  });
  it("holds a standalone original", async () => {
    t.financeDocument.findMany.mockResolvedValue([{ type: "SUPPLIER_INVOICE", referenceNumber: "TEST123" }]);
    expect((await preview()).status).toBe(409);
  });
  it("rejects truncated searches", async () => {
    m.records.mockResolvedValue({ ...empty, truncated: { sales: true } });
    expect((await preview()).status).toBe(409);
  });
  it("does not replace an existing invoice", async () => {
    existing();
    t.financeDocument.findMany.mockResolvedValue([{ type: "SUPPLIER_INVOICE", supplierPayableId: "pay1" }]);
    expect((await preview()).status).toBe(409);
  });
  it("rejects conflicting amounts", async () => {
    existing({ approvedAmount: "20.00", balance: "0.01" });
    expect((await preview()).status).toBe(409);
  });
  it("holds disputed suppliers", async () => {
    t.supplier.findMany.mockResolvedValue([{ name: "Novotel", id: "s", status: "ACTIVE" }]);
    expect((await preview()).status).toBe(409);
  });
  it("refuses a second service or identity", async () => {
    t.supplierService.findMany.mockResolvedValueOnce([{}, {}]);
    expect((await preview()).status).toBe(409);
    t.supplier.findMany.mockResolvedValue([{}, {}]);
    expect((await preview()).status).toBe(409);
  });
  it("cleans up failed readback without attempting a write", async () => {
    const a = await plan();
    m.get.mockResolvedValue(Buffer.from("changed"));
    expect((await apply(a)).status).toBe(409);
    expect(m.del).toHaveBeenCalledOnce();
    expect(m.run).not.toHaveBeenCalled();
  });
  it("rechecks inside the transaction and cleans up on conflict", async () => {
    const a = await plan();
    m.run.mockImplementation((fn) => {
      t.user.findUnique.mockResolvedValue(null);
      return fn(t);
    });
    expect((await apply(a)).status).toBe(409);
    expect(m.del).toHaveBeenCalledOnce();
    expect(t.supplierPayable.create).not.toHaveBeenCalled();
  });
  it("does not delete a possibly committed file or retry after transport failure", async () => {
    m.run.mockRejectedValue(Error("timeout"));
    expect((await apply(await plan())).status).toBe(503);
    expect(m.del).not.toHaveBeenCalled();
    expect(m.run).toHaveBeenCalledOnce();
  });
});

describe("Approval with a payable date and linked evidence", () => {
  const linked = { ...inv, dateFromPayableId: payable.id };
  const evidence = {
    type: "SUPPLIER_PAYMENT_PROOF",
    supplierPayableId: "pay1",
    supplierPayablePaymentId: "tx1",
  };
  it("binds the suggested date to the paid record and records its source", async () => {
    existing();
    t.financeDocument.findMany.mockResolvedValue([evidence]);
    const review = await plan(linked);
    expect(review).toMatchObject({
      paymentCount: 1,
      coveredPayments: 1,
      credit: "0.00",
      paymentStatus: "PAID",
      action: "original",
    });
    expect((await apply(review, linked)).status).toBe(201);
    expect(JSON.parse(t.financeDocument.create.mock.calls[0][0].data.notes)).toMatchObject({
      dateFromPayableId: payable.id,
      corrections: ["invoiceDate"],
    });
    expect(t.supplierPayable.create).not.toHaveBeenCalled();
  });
  it("a missing date source cannot silently create a new draft", async () => {
    expect((await preview(linked)).status).toBe(409);
    expect(m.put).not.toHaveBeenCalled();
  });
  it("rejects a different payable or an undeclared date correction", async () => {
    existing();
    expect((await preview({ ...linked, dateFromPayableId: "another" })).status).toBe(409);
    expect((await preview({ ...linked, corrections: [] })).status).toBe(409);
  });
  it("blocks a suggested date on an unapproved payable", async () => {
    existing({ approvalStatus: "DRAFT" });
    expect((await preview(linked)).status).toBe(409);
  });
  it("a changed payment proof invalidates the review before uploading", async () => {
    existing();
    const review = await plan(linked);
    t.financeDocument.findMany.mockResolvedValue([evidence]);
    expect((await apply(review, linked)).status).toBe(409);
    expect(m.put).not.toHaveBeenCalled();
  });
  it("rejects a forged proof count", async () => {
    existing();
    const review = await plan();
    expect((await apply({ ...review, coveredPayments: 1 })).status).toBe(409);
    expect(m.put).not.toHaveBeenCalled();
  });
  it("counts a proof once per payment even when two sources mention it", async () => {
    existing({
      payments: [
        { ...payment, proofUrl: "legacy", amount: "10" },
        { ...payment, amount: "9.99", id: "tx2" },
      ],
    });
    t.financeDocument.findMany.mockResolvedValue([evidence]);
    expect(await plan()).toMatchObject({ paymentCount: 2, coveredPayments: 1 });
  });
});
