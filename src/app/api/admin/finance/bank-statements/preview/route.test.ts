import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ admin: vi.fn(), account: vi.fn(), lines: vi.fn(), statements: vi.fn(), period: vi.fn(), archive: vi.fn() }));
vi.mock("@/lib/security/requireAdminApiAccess", () => ({ requireAdminApiAccess: mocks.admin }));
vi.mock("@/lib/db", () => ({ db: { bankAccount: { findUnique: mocks.account }, bankStatementLine: { findMany: mocks.lines },
  bankStatement: { findMany: mocks.statements }, accountingPeriod: { findUnique: mocks.period } } }));
vi.mock("@/lib/documents/readOfficeDocument", () => ({ readOfficeArchive: mocks.archive }));
import { POST } from "./route";
const local = "http://localhost:3000";
const csv = "Date,Value Date,Reference,Debit,Credit\n2026-03-05,2026-03-05,TX1,,1000.00\n2026-03-18,,TX2,50.00,";
const hash = createHash("sha256").update(csv).digest("hex");
function call({ origin = local, site = "same-origin", data = csv, filename = "March.csv", fields = {}, contentLength }: {
  origin?: string; site?: string; data?: string; filename?: string; fields?: Record<string, string>; contentLength?: string;
} = {}) {
  const form = new FormData();
  const input = { accountId: "bank", month: "2026-03", openingBalance: "1000.00", closingBalance: "1950.00", sha256: hash, ...fields };
  for (const [k, v] of Object.entries(input)) form.set(k, v);
  form.set("file", new File([data], filename));
  return POST(new Request(local + "/api/admin/finance/bank-statements/preview", { method: "POST", body: form, headers: { origin, "sec-fetch-site": site, ...(contentLength ? { "content-length": contentLength } : {}) } }));
}
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("NEXTAUTH_URL", "https://www.epochjourneys.com");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://www.epochjourneys.com"); vi.stubEnv("EPOCH_ALLOWED_ORIGINS", ""); vi.stubEnv("EPOCH_AI_ALLOWED_ORIGIN", "");
  mocks.admin.mockResolvedValue(null);
  mocks.account.mockResolvedValue({ id: "bank", isActive: true, currency: "EUR" });
  mocks.lines.mockResolvedValue([]); mocks.statements.mockResolvedValue([]); mocks.period.mockResolvedValue(null);
});
afterEach(() => vi.unstubAllEnvs());
describe("Bank ZIP preview API", () => {
  it("returns integer totals and uses account-scoped read-only queries", async () => {
    const res = await call(); expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toMatchObject({ count: 2, creditCents: 100000, debitCents: 5000, balanceStatus: "MATCH", status: "READY_FOR_FURTHER_REVIEW", sha256: hash });
    expect(mocks.lines).toHaveBeenCalledWith(expect.objectContaining({ where: { bankStatement: { bankAccountId: "bank" } }, take: 5001 }));
    expect(mocks.statements).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ bankAccountId: "bank" }) }));
    expect(mocks.period).toHaveBeenCalledWith({ where: { year_month: { year: 2026, month: 3 } }, select: { status: true } });
  });
  it("requires active admin and denies before account or file review", async () => {
    mocks.admin.mockResolvedValueOnce(Response.json({}, { status: 403 }));
    expect((await call()).status).toBe(403);
    expect(mocks.account).not.toHaveBeenCalled(); expect(mocks.lines).not.toHaveBeenCalled();
  });
  it("denies cross-site, spoofed and HTTP production origins", async () => {
    expect((await call({ site: "cross-site" })).status).toBe(403);
    expect((await call({ origin: "https://www.epochjourneys.com.evil.example" })).status).toBe(403);
    vi.stubEnv("NODE_ENV", "production");
    expect((await call()).status).toBe(403);
    expect(mocks.account).not.toHaveBeenCalled();
    expect((await call({ origin: "https://www.epochjourneys.com" })).status).toBe(200);
  });
  it("rejects oversized body and wrong digest, month, extra fields or unsupported filename", async () => {
    expect((await call({ contentLength: "5000000" })).status).toBe(413);
    expect((await call({ fields: { sha256: "0".repeat(64) } })).status).toBe(400);
    expect((await call({ fields: { month: "2026-13" } })).status).toBe(400);
    expect((await call({ fields: { other: "x" } })).status).toBe(400);
    expect((await call({ filename: "March.zip" })).status).toBe(400);
    expect(mocks.account).not.toHaveBeenCalled();
  });
  it("rejects missing or non-EUR account", async () => {
    mocks.account.mockResolvedValueOnce(null);
    expect((await call()).status).toBe(404);
    mocks.account.mockResolvedValueOnce({ id: "bank", isActive: true, currency: "USD" });
    expect((await call()).status).toBe(400);
    expect(mocks.lines).not.toHaveBeenCalled();
  });
  it("blocks known existing statement movement and reference with balance match", async () => {
    mocks.lines.mockResolvedValue([{ reference: "TX1", amount: "1000.00", currency: "EUR", direction: "IN", transactionDate: new Date("2026-03-05"), valueDate: null }]);
    mocks.statements.mockResolvedValue([{ id: "statement", status: "IMPORTED", _count: { lines: 2 } }]);
    const r = await call();
    expect(await r.json()).toMatchObject({ status: "REVIEW_REQUIRED", exactExisting: 1, movementStatements: 1, balanceStatus: "MATCH" });
  });
  it("requires verified office archive before XLSX parse; rejects binary XLS/invalid CSV", async () => {
    mocks.archive.mockResolvedValue({ names: new Set() });
    expect((await call({ filename: "fake.xlsx" })).status).toBe(400);
    expect(mocks.archive).toHaveBeenCalledTimes(1);
    expect((await call({ filename: "fake.xls" })).status).toBe(400);
    const data = "Date,Debit\n2026-03-01,1\0";
    expect((await call({ data, fields: { sha256: createHash("sha256").update(data).digest("hex") } })).status).toBe(400);
    expect(mocks.lines).not.toHaveBeenCalled();
  });
});
