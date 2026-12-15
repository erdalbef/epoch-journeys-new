import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { SupplierStatus, SupplierType } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  payableCount: vi.fn(),
  quoted: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/security/requireAdminApiAccess", () => ({
  requireAdminApiAccess: mocks.requireAdmin,
}));

vi.mock("@/lib/db", () => ({
  db: {
    supplier: {
      findUnique: mocks.findUnique,
      update: mocks.update,
      delete: mocks.delete,
    },
    supplierPayable: {
      count: mocks.payableCount,
    },
  },
}));

vi.mock("@/lib/suppliers/quoteReferences", () => ({
  isReferencedBySavedQuotation: mocks.quoted,
}));

import { PATCH, DELETE } from "./route";

const id = "fictional-hotel";

const linkedCounts = {
  contacts: 0,
  services: 0,
  rates: 0,
  contracts: 0,
  massArrangements: 0,
};

const supplierFixture = {
  id,
  hotelGroupId: null,
  _count: linkedCounts,
};

const patchData = {
  name: "Fictional Hotel",
  type: SupplierType.HOTEL,
  status: SupplierStatus.ACTIVE,
  legalName: "Fictional Legal Entity",
  code: null,
  country: "Portugal",
  city: "Fatima",
  address: null,
  postalCode: null,
  website: null,
  email: null,
  phone: null,
  emergencyPhone: null,
  defaultCurrency: "EUR",
  taxNumber: null,
  paymentTerms: null,
  cancellationTerms: null,
  preferred: false,
  rating: null,
  notes: null,
};

function patchRequest(body: unknown) {
  return new Request(
    "http://localhost:3100/api/admin/suppliers/fictional-hotel",
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

function context() {
  return { params: Promise.resolve({ id }) };
}

function deleteRequest() {
  return new Request(
    "http://localhost:3100/api/admin/suppliers/fictional-hotel",
    { method: "DELETE" },
  );
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.requireAdmin.mockResolvedValue(null);

  mocks.findUnique.mockResolvedValue(supplierFixture);

  mocks.update.mockResolvedValue({
    id,
    name: patchData.name,
    type: SupplierType.HOTEL,
    hotelGroupId: null,
  });

  mocks.delete.mockResolvedValue({ id });

  mocks.payableCount.mockResolvedValue(0);
  mocks.quoted.mockResolvedValue(false);
});

describe("Supplier Hotel Group integrity protection", () => {
  it("requires current database-backed administrator authorization", async () => {
    mocks.requireAdmin.mockResolvedValue(
      NextResponse.json({}, { status: 403 }),
    );

    const response = await PATCH(
      patchRequest(patchData),
      context(),
    );

    expect(response.status).toBe(403);
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects changes to supplier type while a hotel is affiliated", async () => {
    mocks.findUnique.mockResolvedValue({
      id,
      hotelGroupId: "fictional-group",
    });

    const otherType =
      Object.values(SupplierType).find(
        value => value !== SupplierType.HOTEL,
      );

    expect(otherType).toBeDefined();

    const response = await PATCH(
      patchRequest({
        ...patchData,
        type: otherType,
      }),
      context(),
    );

    expect(response.status).toBe(409);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("allows an affiliated hotel to retain its HOTEL category", async () => {
    mocks.findUnique.mockResolvedValue({
      id,
      hotelGroupId: "fictional-group",
    });

    const response = await PATCH(
      patchRequest(patchData),
      context(),
    );

    expect(response.status).toBe(200);

    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id },
      }),
    );

    expect(mocks.update.mock.calls[0][0].data)
      .not.toHaveProperty("hotelGroupId");
  });

  it("atomically protects a non-hotel type change", async () => {
    const response = await PATCH(
      patchRequest({
        ...patchData,
        type: Object.values(SupplierType).find(
          value => value !== SupplierType.HOTEL,
        ),
      }),
      context(),
    );

    expect(response.status).toBe(200);

    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id,
          hotelGroupId: null,
        },
      }),
    );
  });

  it("rejects direct attempts to change hotelGroupId", async () => {
    const response = await PATCH(
      patchRequest({
        ...patchData,
        hotelGroupId: "fictional-group",
      }),
      context(),
    );

    expect(response.status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("returns not found for a missing supplier", async () => {
    mocks.findUnique.mockResolvedValue(null);

    const response = await PATCH(
      patchRequest(patchData),
      context(),
    );

    expect(response.status).toBe(404);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects outdated concurrent supplier updates", async () => {
    mocks.update.mockRejectedValue({ code: "P2025" });

    const response = await PATCH(
      patchRequest({
        ...patchData,
        type: Object.values(SupplierType).find(
          value => value !== SupplierType.HOTEL,
        ),
      }),
      context(),
    );

    expect(response.status).toBe(409);
  });
});

describe("Supplier deletion protection", () => {
  it("requires current administrator authorization", async () => {
    mocks.requireAdmin.mockResolvedValue(
      NextResponse.json({}, { status: 403 }),
    );

    const response = await DELETE(deleteRequest(), context());

    expect(response.status).toBe(403);
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it("prevents deletion of an affiliated hotel", async () => {
    mocks.findUnique.mockResolvedValue({
      hotelGroupId: "fictional-group",
      _count: linkedCounts,
    });

    const response = await DELETE(deleteRequest(), context());

    expect(response.status).toBe(409);
    expect(mocks.delete).not.toHaveBeenCalled();
    expect(mocks.quoted).not.toHaveBeenCalled();
  });

  it("preserves suppliers referenced by saved quotations", async () => {
    mocks.quoted.mockResolvedValue(true);

    const response = await DELETE(deleteRequest(), context());

    expect(response.status).toBe(409);
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it("preserves suppliers with linked financial or operational records", async () => {
    mocks.findUnique.mockResolvedValue({
      hotelGroupId: null,
      _count: {
        ...linkedCounts,
        contracts: 1,
      },
    });

    const response = await DELETE(deleteRequest(), context());

    expect(response.status).toBe(409);
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it("allows deletion of an unlinked independent supplier", async () => {
    const response = await DELETE(deleteRequest(), context());

    expect(response.status).toBe(200);

    expect(mocks.delete).toHaveBeenCalledWith({
      where: {
        id,
        hotelGroupId: null,
      },
    });
  });

  it("returns not found for a missing supplier", async () => {
    mocks.findUnique.mockResolvedValue(null);

    const response = await DELETE(deleteRequest(), context());

    expect(response.status).toBe(404);
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it("prevents deletion if affiliation changes concurrently", async () => {
    mocks.delete.mockRejectedValue({ code: "P2025" });

    const response = await DELETE(deleteRequest(), context());

    expect(response.status).toBe(409);
  });
});