import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { z } from "zod";

import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";

export const runtime = "nodejs";

const recordId = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);

class HotelGroupConflictError extends Error {}

function normalizeName(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ");
}

function groupSnapshot(group: {
  name: string;
  website: string | null;
  salesContactName: string | null;
  salesEmail: string | null;
  salesPhone: string | null;
  notes: string | null;
}) {
  return {
    name: group.name,
    website: group.website,
    salesContactName: group.salesContactName,
    salesEmail: group.salesEmail,
    salesPhone: group.salesPhone,
    notes: group.notes,
  };
}

const websiteSchema = z.string().trim().max(300).url()
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === "https:" || url.protocol === "http:") &&
        !url.username &&
        !url.password
      );
    } catch {
      return false;
    }
  });

const groupData = z.object({
  name: z.string().trim().min(1).max(160)
    .refine((value) => !/[\u0000-\u001f\u007f]/.test(value))
    .transform(normalizeName)
    .pipe(z.string().min(1).max(160)),
  website: websiteSchema.nullable(),
  salesContactName: z.string().trim().min(1).max(160).nullable(),
  salesEmail: z.string().trim().max(254).email().nullable(),
  salesPhone: z.string().trim().min(3).max(50)
    .regex(/^[0-9+(). -]+$/).nullable(),
  notes: z.string().trim().max(2000).nullable(),
}).strict();

const inputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("GET_AFFILIATION"),
    supplierId: recordId,
  }).strict(),

  z.object({
    action: z.literal("ASSIGN"),
    approved: z.literal(true),
    supplierId: recordId,
    hotelGroupId: recordId.nullable(),
    expectedHotelGroupId: recordId.nullable(),
    expectedUpdatedAt: z.string().datetime(),
  }).strict(),

  z.object({
    action: z.literal("LIST"),
    search: z.string().trim().max(160).optional(),
  }).strict(),

  z.object({
    action: z.literal("CREATE"),
    approved: z.literal(true),
    group: groupData,
  }).strict(),

  z.object({
    action: z.literal("UPDATE"),
    approved: z.literal(true),
    groupId: recordId,
    expectedUpdatedAt: z.string().datetime(),
    group: groupData,
  }).strict(),
]);

const groupSelect = {
  id: true,
  name: true,
  website: true,
  salesContactName: true,
  salesEmail: true,
  salesPhone: true,
  notes: true,
  updatedAt: true,
  _count: {
    select: { suppliers: true },
  },
} as const;

function reply(
  body: object,
  status = 200,
  headers: Record<string, string> = {},
) {
  return NextResponse.json(body, {
    status,
    headers: {
      ...headers,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(request: Request) {
  try {
    const denied = await requireAdminApiAccess();

    if (denied) {
      denied.headers.set("Cache-Control", "private, no-store");
      return denied;
    }

    if (!isTrustedEpochAiOrigin(
      request.headers.get("origin"),
      process.env.NODE_ENV,
      process.env.EPOCH_ALLOWED_ORIGINS,
    )) {
      return reply({ error: "Invalid request origin." }, 403);
    }

    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return reply({ error: "Authentication required." }, 401);
    }

    const actorId = session.user.id;

    const limit = checkRateLimit(
      `hotel-group-management:${actorId}`,
      40,
      10 * 60_000,
    );

    if (!limit.allowed) {
      return reply(
        { error: "Hotel Group request limit reached." },
        429,
        { "Retry-After": String(limit.retryAfter) },
      );
    }

    if (!(await isRequestWithinLimit(request, 16384))) {
      return reply({ error: "Request is too large." }, 413);
    }

    const parsed = inputSchema.safeParse(
      await request.json().catch(() => null),
    );

    if (!parsed.success) {
      return reply({ error: "Invalid Hotel Group request." }, 400);
    }

    const input = parsed.data;

    if (input.action === "GET_AFFILIATION") {
      const supplier = await db.supplier.findUnique({
        where: {
          id: input.supplierId,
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

      if (!supplier) {
        return reply({ error: "Hotel record not found." }, 404);
      }

      return reply({
        supplier,
        automaticAction: false,
      });
    }

    if (input.action === "ASSIGN") {
      if (input.hotelGroupId === input.expectedHotelGroupId) {
        return reply({
          error: "Hotel Group affiliation has not changed.",
        }, 400);
      }

      const supplier = await db.$transaction(async (tx) => {
        const previous = await tx.supplier.findFirst({
          where: {
            id: input.supplierId,
            type: "HOTEL",
            hotelGroupId: input.expectedHotelGroupId,
            updatedAt: new Date(input.expectedUpdatedAt),
          },
          select: {
            id: true,
            name: true,
            hotelGroupId: true,
            hotelGroup: {
              select: { id: true, name: true },
            },
          },
        });

        if (!previous) {
          throw new HotelGroupConflictError(
            "Hotel changed or no longer exists. Reload before assigning a group.",
          );
        }

        const nextGroup = input.hotelGroupId
          ? await tx.hotelGroup.findUnique({
              where: { id: input.hotelGroupId },
              select: { id: true, name: true },
            })
          : null;

        if (input.hotelGroupId && !nextGroup) {
          throw new HotelGroupConflictError(
            "Hotel Group no longer exists. Refresh the group list.",
          );
        }

        const updated = await tx.supplier.update({
          where: {
            id: input.supplierId,
            type: "HOTEL",
            hotelGroupId: input.expectedHotelGroupId,
            updatedAt: new Date(input.expectedUpdatedAt),
          },
          data: {
            hotelGroupId: input.hotelGroupId,
          },
          select: {
            id: true,
            name: true,
            hotelGroupId: true,
            updatedAt: true,
          },
        });

        const eventType =
          previous.hotelGroupId === null
            ? "HOTEL_ASSIGNED"
            : input.hotelGroupId === null
              ? "HOTEL_UNASSIGNED"
              : "HOTEL_GROUP_CHANGED";

        await tx.hotelGroupAuditEvent.create({
          data: {
            actorId,
            eventType,
            targetType: "HOTEL",
            targetId: previous.id,
            targetName: previous.name,
            previousValues: {
              hotelGroupId: previous.hotelGroupId,
              hotelGroupName: previous.hotelGroup?.name ?? null,
            },
            newValues: {
              hotelGroupId: nextGroup?.id ?? null,
              hotelGroupName: nextGroup?.name ?? null,
            },
          },
        });

        return updated;
      });

      return reply({
        success: true,
        supplier,
        automaticAction: false,
      });
    }

    if (input.action === "LIST") {
      const search = normalizeName(input.search ?? "");

      const groups = await db.hotelGroup.findMany({
        where: search
          ? { nameKey: { contains: search.toLowerCase() } }
          : {},
        select: groupSelect,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: 101,
      });

      return reply({
        groups: groups.slice(0, 100),
        truncated: groups.length > 100,
        automaticAction: false,
      });
    }

    const data = {
      ...input.group,
      nameKey: input.group.name.toLowerCase(),
    };

    if (input.action === "CREATE") {
      const group = await db.$transaction(async (tx) => {
        const created = await tx.hotelGroup.create({
          data,
          select: groupSelect,
        });

        await tx.hotelGroupAuditEvent.create({
          data: {
            actorId,
            eventType: "GROUP_CREATED",
            targetType: "HOTEL_GROUP",
            targetId: created.id,
            targetName: created.name,
            newValues: groupSnapshot(created),
          },
        });

        return created;
      });

      return reply({
        success: true,
        group,
        automaticAction: false,
      }, 201);
    }

    const group = await db.$transaction(async (tx) => {
      const previous = await tx.hotelGroup.findUnique({
        where: { id: input.groupId },
        select: {
          id: true,
          name: true,
          website: true,
          salesContactName: true,
          salesEmail: true,
          salesPhone: true,
          notes: true,
          updatedAt: true,
        },
      });

      if (
        !previous ||
        previous.updatedAt.getTime() !==
          new Date(input.expectedUpdatedAt).getTime()
      ) {
        throw new HotelGroupConflictError(
          "Hotel Group changed or no longer exists. Reload before editing.",
        );
      }

      const updated = await tx.hotelGroup.update({
        where: {
          id: input.groupId,
          updatedAt: new Date(input.expectedUpdatedAt),
        },
        data,
        select: groupSelect,
      });

      await tx.hotelGroupAuditEvent.create({
        data: {
          actorId,
          eventType: "GROUP_UPDATED",
          targetType: "HOTEL_GROUP",
          targetId: updated.id,
          targetName: updated.name,
          previousValues: groupSnapshot(previous),
          newValues: groupSnapshot(updated),
        },
      });

      return updated;
    });

    return reply({
      success: true,
      group,
      automaticAction: false,
    });

  } catch (error) {
    if (error instanceof HotelGroupConflictError) {
      return reply({ error: error.message }, 409);
    }

    const code = typeof error === "object" && error !== null
      && "code" in error ? error.code : null;

    if (code === "P2002") {
      return reply({
        error: "A Hotel Group with this name already exists.",
      }, 409);
    }

    if (code === "P2025" || code === "P2003") {
      return reply({
        error: "The Hotel Group or hotel record changed. Reload before retrying.",
      }, 409);
    }

    console.error(
      "HOTEL_GROUP_MANAGEMENT_ERROR",
      error instanceof Error ? error.name : "UnknownError",
    );

    return reply({
      error: "Could not complete Hotel Group request. No successful change was confirmed.",
    }, 500);
  }
}