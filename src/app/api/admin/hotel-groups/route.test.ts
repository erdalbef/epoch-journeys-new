import { beforeEach, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";

import { POST } from "./route";

vi.mock("server-only", () => ({}));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(),
}));

vi.mock("@/lib/authOptions", () => ({
  authOptions: {},
}));

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: vi.fn(),
    supplier: {
      update: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
    },
    hotelGroup: {
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn(),
    },
    hotelGroupAuditEvent: {
      create: vi.fn(),
    },
  },
}));

vi.mock("@/lib/security/requireAdminApiAccess", () => ({
  requireAdminApiAccess: vi.fn(),
}));

vi.mock("@/lib/security/epochAiTrustedOrigin", () => ({
  isTrustedEpochAiOrigin: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(),
}));

const groupData = {
  name: "Fictional Hotel Group",
  website: "https://example.com",
  salesContactName: null,
  salesEmail: "sales@example.com",
  salesPhone: null,
  notes: null,
};

const fixture = {
  id: "fictional-group",
  ...groupData,
  updatedAt: new Date("2026-12-01T12:00:00.000Z"),
  _count: { suppliers: 0 },
};

const createInput = {
  action: "CREATE",
  approved: true,
  group: groupData,
};

const updateInput = {
  action: "UPDATE",
  approved: true,
  groupId: fixture.id,
  expectedUpdatedAt: fixture.updatedAt.toISOString(),
  group: groupData,
};

const hotelFixture = {
  id: "fictional-hotel",
  name: "Fictional Hotel",
  hotelGroupId: fixture.id,
  updatedAt: new Date("2026-12-02T12:00:00.000Z"),
};

const assignmentInput = {
  action: "ASSIGN",
  approved: true,
  supplierId: hotelFixture.id,
  hotelGroupId: fixture.id,
  expectedHotelGroupId: null,
  expectedUpdatedAt: "2026-12-01T12:00:00.000Z",
};

function request(body: unknown) {
  return new Request(
    "http://localhost:3100/api/admin/hotel-groups",
    {
      method: "POST",
      headers: {
        origin: "http://localhost:3100",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  vi.resetAllMocks();

  vi.mocked(requireAdminApiAccess).mockResolvedValue(null);

  vi.mocked(isTrustedEpochAiOrigin).mockReturnValue(true);

  vi.mocked(getServerSession).mockResolvedValue({
    user: { id: "fictional-admin", role: "ADMIN" },
  } as never);

  vi.mocked(checkRateLimit).mockReturnValue({
    allowed: true,
    retryAfter: 0,
  } as never);

  vi.mocked(db.supplier.update)
    .mockResolvedValue(hotelFixture as never);

  vi.mocked(db.hotelGroup.findMany)
    .mockResolvedValue([fixture] as never);

  vi.mocked(db.hotelGroup.create)
    .mockResolvedValue(fixture as never);

  vi.mocked(db.hotelGroup.update)
    .mockResolvedValue(fixture as never);

  vi.mocked(db.supplier.findFirst).mockResolvedValue({
    id: hotelFixture.id,
    name: hotelFixture.name,
    hotelGroupId: null,
    hotelGroup: null,
  } as never);

  vi.mocked(db.hotelGroup.findUnique)
    .mockResolvedValue(fixture as never);

  vi.mocked(db.hotelGroupAuditEvent.create)
    .mockResolvedValue({ id: "fictional-audit-event" } as never);

  const transactionClient = {
    supplier: {
      findFirst: db.supplier.findFirst,
      update: db.supplier.update,
    },
    hotelGroup: {
      create: db.hotelGroup.create,
      findUnique: db.hotelGroup.findUnique,
      update: db.hotelGroup.update,
    },
    hotelGroupAuditEvent: {
      create: db.hotelGroupAuditEvent.create,
    },
  };

  vi.mocked(db.$transaction).mockImplementation(
    (async (callback: unknown) => {
      if (typeof callback !== "function") {
        throw new Error("Expected interactive transaction.");
      }

      return await (
        callback as unknown as
          (client: typeof transactionClient) => Promise<unknown>
      )(transactionClient);
    }) as never,
  );
});

describe("Secure Hotel Group management", () => {
  it("rejects unauthorized administrators", async () => {
    vi.mocked(requireAdminApiAccess).mockResolvedValue(
      NextResponse.json({}, { status: 401 }),
    );

    expect((await POST(request(createInput))).status).toBe(401);
    expect(db.hotelGroup.create).not.toHaveBeenCalled();
  });

  it("rejects untrusted request origins", async () => {
    vi.mocked(isTrustedEpochAiOrigin).mockReturnValue(false);

    expect((await POST(request(createInput))).status).toBe(403);
    expect(db.hotelGroup.create).not.toHaveBeenCalled();
  });

  it("requires an authenticated user identity", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);

    expect((await POST(request(createInput))).status).toBe(401);
    expect(db.hotelGroup.create).not.toHaveBeenCalled();
  });

  it("enforces the request rate limit", async () => {
    vi.mocked(checkRateLimit).mockReturnValue({
      allowed: false,
      retryAfter: 60,
    } as never);

    expect((await POST(request(createInput))).status).toBe(429);
    expect(db.hotelGroup.create).not.toHaveBeenCalled();
  });

  it("rejects oversized requests", async () => {
    const response = await POST(request({
      ...createInput,
      group: { ...groupData, notes: "x".repeat(20000) },
    }));

    expect(response.status).toBe(413);
    expect(db.hotelGroup.create).not.toHaveBeenCalled();
  });

  it("lists groups without performing writes", async () => {
    const response = await POST(request({
      action: "LIST",
      search: "FICTIONAL",
    }));

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control"))
      .toContain("no-store");

    expect(db.hotelGroup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { nameKey: { contains: "fictional" } },
        take: 101,
      }),
    );

    expect((await response.json()).groups).toHaveLength(1);
    expect(db.hotelGroup.create).not.toHaveBeenCalled();
    expect(db.hotelGroup.update).not.toHaveBeenCalled();
  });

  it("reports truncated group lists", async () => {
    vi.mocked(db.hotelGroup.findMany).mockResolvedValue(
      Array.from({ length: 101 }, (_, index) => ({
        ...fixture,
        id: `fictional-${index}`,
      })) as never,
    );

    const result = await (
      await POST(request({ action: "LIST" }))
    ).json();

    expect(result.groups).toHaveLength(100);
    expect(result.truncated).toBe(true);
  });

  it("requires explicit approval for creation", async () => {
    expect((await POST(request({
      ...createInput,
      approved: false,
    }))).status).toBe(400);

    expect(db.hotelGroup.create).not.toHaveBeenCalled();
  });

  it("creates a normalized unique group name", async () => {
    const response = await POST(request({
      ...createInput,
      group: {
        ...groupData,
        name: "  FICTIONAL   Hotel Group  ",
      },
    }));

    expect(response.status).toBe(201);

    expect(db.hotelGroup.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          ...groupData,
          name: "FICTIONAL Hotel Group",
          nameKey: "fictional hotel group",
        },
      }),
    );
  });

  it("rejects duplicate normalized names", async () => {
    vi.mocked(db.hotelGroup.create)
      .mockRejectedValue({ code: "P2002" });

    expect((await POST(request(createInput))).status).toBe(409);
  });

  it("rejects invalid contact email addresses", async () => {
    expect((await POST(request({
      ...createInput,
      group: { ...groupData, salesEmail: "invalid-email" },
    }))).status).toBe(400);

    expect(db.hotelGroup.create).not.toHaveBeenCalled();
  });

  it("rejects unsafe website protocols", async () => {
    expect((await POST(request({
      ...createInput,
      group: { ...groupData, website: "file:///private.txt" },
    }))).status).toBe(400);

    expect(db.hotelGroup.create).not.toHaveBeenCalled();
  });

  it("uses optimistic concurrency for approved updates", async () => {
    const response = await POST(request(updateInput));

    expect(response.status).toBe(200);

    expect(db.hotelGroup.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: fixture.id,
          updatedAt: fixture.updatedAt,
        },
      }),
    );
  });

  it("rejects outdated group updates", async () => {
    vi.mocked(db.hotelGroup.update)
      .mockRejectedValue({ code: "P2025" });

    expect((await POST(request(updateInput))).status).toBe(409);
  });

  it("does not support group deletion", async () => {
    expect((await POST(request({
      action: "DELETE",
      groupId: fixture.id,
      approved: true,
    }))).status).toBe(400);

    expect(db.hotelGroup.update).not.toHaveBeenCalled();
  });

  it("does not disclose private database errors", async () => {
    vi.mocked(db.hotelGroup.create).mockRejectedValue(
      new Error("Fictional private database details"),
    );

    const response = await POST(request(createInput));

    expect(response.status).toBe(500);
    expect(await response.text())
      .not.toContain("private database details");
  });
});

describe("Approved Hotel Group assignment", () => {
  it("assigns a hotel without changing other supplier fields", async () => {
    const response = await POST(request(assignmentInput));

    expect(response.status).toBe(200);

    expect(db.supplier.update).toHaveBeenCalledWith({
      where: {
        id: hotelFixture.id,
        type: "HOTEL",
        hotelGroupId: null,
        updatedAt: new Date(assignmentInput.expectedUpdatedAt),
      },
      data: {
        hotelGroupId: fixture.id,
      },
      select: {
        id: true,
        name: true,
        hotelGroupId: true,
        updatedAt: true,
      },
    });

    const result = await response.json();

    expect(result.supplier.hotelGroupId).toBe(fixture.id);
    expect(result.automaticAction).toBe(false);
    expect(db.hotelGroup.update).not.toHaveBeenCalled();
  });

  it("allows an approved removal of group affiliation", async () => {
    vi.mocked(db.supplier.findFirst).mockResolvedValue({
      id: hotelFixture.id,
      name: hotelFixture.name,
      hotelGroupId: fixture.id,
      hotelGroup: { id: fixture.id, name: fixture.name },
    } as never);

    vi.mocked(db.supplier.update).mockResolvedValue({
      ...hotelFixture,
      hotelGroupId: null,
    } as never);

    const response = await POST(request({
      ...assignmentInput,
      hotelGroupId: null,
      expectedHotelGroupId: fixture.id,
    }));

    expect(response.status).toBe(200);

    expect(db.supplier.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { hotelGroupId: null },
      }),
    );
  });

  it("requires explicit assignment approval", async () => {
    const response = await POST(request({
      ...assignmentInput,
      approved: false,
    }));

    expect(response.status).toBe(400);
    expect(db.supplier.update).not.toHaveBeenCalled();
  });

  it("rejects outdated or non-hotel supplier assignments", async () => {
    vi.mocked(db.supplier.update)
      .mockRejectedValue({ code: "P2025" });

    expect((await POST(request(assignmentInput))).status)
      .toBe(409);
  });

  it("handles unavailable group relationships", async () => {
    vi.mocked(db.supplier.update)
      .mockRejectedValue({ code: "P2003" });

    expect((await POST(request(assignmentInput))).status)
      .toBe(409);
  });

  it("rejects unchanged group affiliations", async () => {
    const response = await POST(request({
      ...assignmentInput,
      expectedHotelGroupId: fixture.id,
    }));

    expect(response.status).toBe(400);
    expect(db.supplier.update).not.toHaveBeenCalled();
  });

  it("rejects invalid group identifiers", async () => {
    const response = await POST(request({
      ...assignmentInput,
      hotelGroupId: "../invalid",
    }));

    expect(response.status).toBe(400);
    expect(db.supplier.update).not.toHaveBeenCalled();
  });

  it("does not allow unauthorized hotel assignment", async () => {
    vi.mocked(requireAdminApiAccess).mockResolvedValue(
      NextResponse.json({}, { status: 401 }),
    );

    expect((await POST(request(assignmentInput))).status)
      .toBe(401);

    expect(db.supplier.update).not.toHaveBeenCalled();
  });

  it("rejects attempts to overwrite supplier legal information", async () => {
    const response = await POST(request({
      ...assignmentInput,
      legalName: "Unauthorized replacement",
      taxNumber: "Unauthorized replacement",
    }));

    expect(response.status).toBe(400);
    expect(db.supplier.update).not.toHaveBeenCalled();
  });
});

describe("Hotel Group affiliation lookup", () => {
  const input = {
    action: "GET_AFFILIATION",
    supplierId: hotelFixture.id,
  };

  it("returns the current hotel affiliation without writes", async () => {
    vi.mocked(db.supplier.findUnique).mockResolvedValue({
      ...hotelFixture,
      hotelGroup: { id: fixture.id, name: fixture.name },
    } as never);

    const response = await POST(request(input));
    const result = await response.json();

    expect(response.status).toBe(200);

    expect(db.supplier.findUnique).toHaveBeenCalledWith({
      where: {
        id: hotelFixture.id,
        type: "HOTEL",
      },
      select: {
        id: true,
        name: true,
        hotelGroupId: true,
        updatedAt: true,
        hotelGroup: {
          select: { id: true, name: true },
        },
      },
    });

    expect(result.supplier.hotelGroup.name).toBe(fixture.name);
    expect(result.automaticAction).toBe(false);
    expect(db.supplier.update).not.toHaveBeenCalled();
  });

  it("supports hotels without group affiliation", async () => {
    vi.mocked(db.supplier.findUnique).mockResolvedValue({
      ...hotelFixture,
      hotelGroupId: null,
      hotelGroup: null,
    } as never);

    const result = await (await POST(request(input))).json();

    expect(result.supplier.hotelGroupId).toBeNull();
    expect(result.supplier.hotelGroup).toBeNull();
    expect(db.supplier.update).not.toHaveBeenCalled();
  });

  it("rejects unavailable or non-hotel records", async () => {
    vi.mocked(db.supplier.findUnique).mockResolvedValue(null);

    expect((await POST(request(input))).status).toBe(404);
  });

  it("protects affiliation details from unauthorized access", async () => {
    vi.mocked(requireAdminApiAccess).mockResolvedValue(
      NextResponse.json({}, { status: 401 }),
    );

    expect((await POST(request(input))).status).toBe(401);
    expect(db.supplier.findUnique).not.toHaveBeenCalled();
  });

  it("rejects invalid supplier identifiers", async () => {
    expect((await POST(request({
      ...input,
      supplierId: "../invalid",
    }))).status).toBe(400);

    expect(db.supplier.findUnique).not.toHaveBeenCalled();
  });
});

describe("Hotel Group audit transactions", () => {
  it("records the administrator when a group is created", async () => {
    const response = await POST(request(createInput));

    expect(response.status).toBe(201);

    expect(db.hotelGroupAuditEvent.create).toHaveBeenCalledWith({
      data: {
        actorId: "fictional-admin",
        eventType: "GROUP_CREATED",
        targetType: "HOTEL_GROUP",
        targetId: fixture.id,
        targetName: fixture.name,
        newValues: groupData,
      },
    });

    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });

  it("records previous and new values when a group is edited", async () => {
    const revisedData = {
      ...groupData,
      name: "Fictional Hotel Group Revised",
    };

    const revisedFixture = {
      ...fixture,
      ...revisedData,
    };

    vi.mocked(db.hotelGroup.update)
      .mockResolvedValue(revisedFixture as never);

    const response = await POST(request({
      ...updateInput,
      group: revisedData,
    }));

    expect(response.status).toBe(200);

    expect(db.hotelGroupAuditEvent.create).toHaveBeenCalledWith({
      data: {
        actorId: "fictional-admin",
        eventType: "GROUP_UPDATED",
        targetType: "HOTEL_GROUP",
        targetId: fixture.id,
        targetName: revisedFixture.name,
        previousValues: groupData,
        newValues: revisedData,
      },
    });
  });

  it("records the previous and new hotel affiliation", async () => {
    const response = await POST(request(assignmentInput));

    expect(response.status).toBe(200);

    expect(db.hotelGroupAuditEvent.create).toHaveBeenCalledWith({
      data: {
        actorId: "fictional-admin",
        eventType: "HOTEL_ASSIGNED",
        targetType: "HOTEL",
        targetId: hotelFixture.id,
        targetName: hotelFixture.name,
        previousValues: {
          hotelGroupId: null,
          hotelGroupName: null,
        },
        newValues: {
          hotelGroupId: fixture.id,
          hotelGroupName: fixture.name,
        },
      },
    });
  });

  it("does not confirm group creation when audit recording fails", async () => {
    vi.mocked(db.hotelGroupAuditEvent.create).mockRejectedValue(
      new Error("Fictional audit write failure"),
    );

    const response = await POST(request(createInput));

    expect(response.status).toBe(500);
    expect(db.hotelGroup.create).toHaveBeenCalled();
    expect(db.hotelGroupAuditEvent.create).toHaveBeenCalled();
    expect(await response.text()).not.toContain("audit write failure");
  });
});
