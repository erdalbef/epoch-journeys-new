import { getServerSession } from "next-auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "@/lib/db";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { POST } from "./route";

vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ db: { $transaction: vi.fn() } }));
vi.mock("@/lib/security/requireAdminApiAccess", () => ({ requireAdminApiAccess: vi.fn() }));

const example = {
  approved: true,
  supplierName: " Example Software Ltd ",
  serviceName: "Software Subscription",
  serviceType: "OTHER",
  currency: "EUR",
};

const tx = {
  $queryRaw: vi.fn(),
  supplier: { findFirst: vi.fn(), create: vi.fn() },
};

function request(body: unknown = example, origin = "https://www.epochjourneys.com") {
  return new Request("https://www.epochjourneys.com/api/admin/epoch-ai/finance/supplier-invoice-draft/supplier", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.mocked(requireAdminApiAccess).mockResolvedValue(null);
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: "admin-1" } });
  vi.mocked(db.$transaction).mockImplementation(async (run) => {
    return (run as unknown as (client: typeof tx) => Promise<unknown>)(tx);
  });
  tx.$queryRaw.mockResolvedValue([{ locked: true }]);
  tx.supplier.findFirst.mockResolvedValue(null);
});

afterEach(() => vi.resetAllMocks());

describe("supplier registration from an invoice draft", () => {
  it("requires both authorized admin access and explicit approval", async () => {
    vi.mocked(requireAdminApiAccess).mockResolvedValueOnce(Response.json({}, { status: 403 }) as never);
    expect((await POST(request())).status).toBe(403);
    expect((await POST(request({ ...example, approved: false }))).status).toBe(400);
    expect((await POST(request(example, "https://example.com"))).status).toBe(403);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("creates the approved supplier and its service together and records who approved them", async () => {
    const supplier = { id: "supplier-1", services: [{ id: "service-1" }] };
    tx.supplier.create.mockResolvedValue(supplier);

    const response = await POST(request());

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ supplier });
    expect(tx.supplier.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        name: "Example Software Ltd",
        legalName: "Example Software Ltd",
        defaultCurrency: "EUR",
        status: "ACTIVE",
        type: "OTHER",
        notes: expect.stringContaining("admin-1"),
        services: { create: { name: "Software Subscription", type: "OTHER", notes: expect.stringContaining("admin-1") } },
      }),
    }));
    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });

  it("checks the CRM name and legal name before creating a supplier", async () => {
    tx.supplier.findFirst.mockResolvedValue({ id: "existing-supplier" });

    const response = await POST(request());

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ supplierExists: true });
    expect(tx.supplier.findFirst).toHaveBeenCalledWith({
      where: { OR: [
        { name: { equals: "Example Software Ltd", mode: "insensitive" } },
        { legalName: { equals: "Example Software Ltd", mode: "insensitive" } },
      ] },
      select: { id: true },
    });
    expect(tx.supplier.create).not.toHaveBeenCalled();
  });

  it("does not create another supplier while a matching registration is in progress", async () => {
    tx.$queryRaw.mockResolvedValue([{ locked: false }]);

    expect((await POST(request())).status).toBe(409);
    expect(tx.supplier.create).not.toHaveBeenCalled();
  });
});
