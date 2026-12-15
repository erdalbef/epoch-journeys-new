import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";

import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

import { GET } from "./route";

vi.mock("server-only", () => ({}));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(),
}));

vi.mock("@/lib/authOptions", () => ({
  authOptions: {},
}));

vi.mock("@/lib/db", () => ({
  db: {
    hotelGroupAuditEvent: {
      findMany: vi.fn(),
    },
  },
}));

vi.mock("@/lib/security/requireAdminApiAccess", () => ({
  requireAdminApiAccess: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(),
}));

const eventFixture = {
  id: "fictional-audit",
  actorId: "fictional-admin",
  eventType: "HOTEL_ASSIGNED",
  targetType: "HOTEL",
  targetId: "fictional-hotel",
  targetName: "Fictional Hotel",
  previousValues: {
    hotelGroupId: null,
    hotelGroupName: null,
  },
  newValues: {
    hotelGroupId: "fictional-group",
    hotelGroupName: "Fictional Group",
  },
  createdAt: new Date("2026-12-14T10:00:00.000Z"),
  actor: {
    id: "fictional-admin",
    fullName: "Fictional Administrator",
    email: "admin@example.invalid",
  },
};

function request(query = "") {
  return new Request(
    `http://localhost:3100/api/admin/hotel-groups/audit${query}`,
  );
}

beforeEach(() => {
  vi.resetAllMocks();

  vi.mocked(requireAdminApiAccess).mockResolvedValue(null);

  vi.mocked(getServerSession).mockResolvedValue({
    user: {
      id: "fictional-admin",
      role: "ADMIN",
    },
  } as never);

  vi.mocked(checkRateLimit).mockReturnValue({
    allowed: true,
    retryAfter: 0,
  } as never);

  vi.mocked(db.hotelGroupAuditEvent.findMany)
    .mockResolvedValue([eventFixture] as never);
});

describe("Read-only Hotel Group audit API", () => {
  it("requires administrator authorization", async () => {
    vi.mocked(requireAdminApiAccess).mockResolvedValue(
      NextResponse.json({}, { status: 403 }),
    );

    const response = await GET(request());

    expect(response.status).toBe(403);
    expect(db.hotelGroupAuditEvent.findMany).not.toHaveBeenCalled();
  });

  it("requires an authenticated user", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);

    const response = await GET(request());

    expect(response.status).toBe(401);
    expect(db.hotelGroupAuditEvent.findMany).not.toHaveBeenCalled();
  });

  it("enforces the audit request rate limit", async () => {
    vi.mocked(checkRateLimit).mockReturnValue({
      allowed: false,
      retryAfter: 60,
    } as never);

    expect((await GET(request())).status).toBe(429);
    expect(db.hotelGroupAuditEvent.findMany).not.toHaveBeenCalled();
  });

  it("returns audit events without performing writes", async () => {
    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control"))
      .toContain("no-store");

    const result = await response.json();

    expect(result.readOnly).toBe(true);
    expect(result.events).toHaveLength(1);
    expect(result.events[0].actor.fullName)
      .toBe("Fictional Administrator");

    expect(db.hotelGroupAuditEvent.findMany).toHaveBeenCalledTimes(1);
  });

  it("applies event, target, administrator and date filters", async () => {
    const response = await GET(request(
      "?page=2&pageSize=30" +
      "&eventType=HOTEL_ASSIGNED" +
      "&targetType=HOTEL" +
      "&actorId=admin-1" +
      "&targetId=hotel-1" +
      "&targetName=Regina" +
      "&from=2026-12-01" +
      "&to=2026-12-15",
    ));

    expect(response.status).toBe(200);

    expect(db.hotelGroupAuditEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          eventType: "HOTEL_ASSIGNED",
          targetType: "HOTEL",
          actorId: "admin-1",
          targetId: "hotel-1",
          targetName: {
            contains: "Regina",
            mode: "insensitive",
          },
          createdAt: {
            gte: new Date("2026-12-01T00:00:00.000Z"),
            lte: new Date("2026-12-15T23:59:59.999Z"),
          },
        },
        skip: 30,
        take: 31,
      }),
    );
  });

  it("filters group history including affiliated hotel changes", async () => {
    const response = await GET(request(
      "?groupId=fictional-group",
    ));

    expect(response.status).toBe(200);

    expect(db.hotelGroupAuditEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            {
              targetType: "HOTEL_GROUP",
              targetId: "fictional-group",
            },
            {
              targetType: "HOTEL",
              OR: [
                {
                  previousValues: {
                    path: ["hotelGroupId"],
                    equals: "fictional-group",
                  },
                },
                {
                  newValues: {
                    path: ["hotelGroupId"],
                    equals: "fictional-group",
                  },
                },
              ],
            },
          ],
        },
      }),
    );
  });

  it("searches administrators by name or email", async () => {
    const response = await GET(request(
      "?actorSearch=Erdal",
    ));

    expect(response.status).toBe(200);

    expect(db.hotelGroupAuditEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          actor: {
            is: {
              OR: [
                {
                  fullName: {
                    contains: "Erdal",
                    mode: "insensitive",
                  },
                },
                {
                  email: {
                    contains: "Erdal",
                    mode: "insensitive",
                  },
                },
              ],
            },
          },
        },
      }),
    );
  });
  it("rejects invalid event types", async () => {
    const response = await GET(request("?eventType=UNAUTHORIZED_EVENT"));

    expect(response.status).toBe(400);
    expect(db.hotelGroupAuditEvent.findMany).not.toHaveBeenCalled();
  });

  it("rejects invalid date ranges", async () => {
    const response = await GET(request(
      "?from=2026-12-20&to=2026-12-01",
    ));

    expect(response.status).toBe(400);
    expect(db.hotelGroupAuditEvent.findMany).not.toHaveBeenCalled();
  });

  it("rejects invalid calendar dates", async () => {
    const response = await GET(request("?from=2026-99-99"));

    expect(response.status).toBe(400);
    expect(db.hotelGroupAuditEvent.findMany).not.toHaveBeenCalled();
  });

  it("supports paginated results", async () => {
    vi.mocked(db.hotelGroupAuditEvent.findMany).mockResolvedValue(
      Array.from({ length: 31 }, (_, index) => ({
        ...eventFixture,
        id: `fictional-${index}`,
      })) as never,
    );

    const result = await (
      await GET(request())
    ).json();

    expect(result.events).toHaveLength(30);
    expect(result.hasMore).toBe(true);
    expect(result.page).toBe(1);
  });

  it("does not expose internal database errors", async () => {
    vi.mocked(db.hotelGroupAuditEvent.findMany)
      .mockRejectedValue(
        new Error("Fictional private database information"),
      );

    const response = await GET(request());

    expect(response.status).toBe(500);
    expect(await response.text())
      .not.toContain("private database information");
  });

  it("rejects unsupported query parameters", async () => {
    const response = await GET(request("?delete=true"));

    expect(response.status).toBe(400);
    expect(db.hotelGroupAuditEvent.findMany).not.toHaveBeenCalled();
  });
});