import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";

import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";

export const runtime = "nodejs";

const eventTypes = [
  "GROUP_CREATED",
  "GROUP_UPDATED",
  "HOTEL_ASSIGNED",
  "HOTEL_UNASSIGNED",
  "HOTEL_GROUP_CHANGED",
] as const;

const dateOnly = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0, 10) === value;
  });

const querySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(30),
  eventType: z.enum(eventTypes).optional(),
  targetType: z.enum(["HOTEL", "HOTEL_GROUP"]).optional(),
  actorId: z.string().trim().min(1).max(100).optional(),
  actorSearch: z.string().trim().min(1).max(160).optional(),
  groupId: z.string().trim().min(1).max(100).optional(),
  targetId: z.string().trim().min(1).max(100).optional(),
  targetName: z.string().trim().max(160).optional(),
  from: dateOnly.optional(),
  to: dateOnly.optional(),
}).strict();

function reply(body: object, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(request: Request) {
  try {
    const denied = await requireAdminApiAccess();

    if (denied) {
      denied.headers.set("Cache-Control", "private, no-store");
      return denied;
    }

    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return reply({ error: "Authentication required." }, 401);
    }

    const limit = checkRateLimit(
      `hotel-group-audit:${session.user.id}`,
      60,
      10 * 60_000,
    );

    if (!limit.allowed) {
      return reply({
        error: "Audit history request limit reached.",
      }, 429);
    }

    const url = new URL(request.url);

    const parsed = querySchema.safeParse(
      Object.fromEntries(url.searchParams.entries()),
    );

    if (!parsed.success) {
      return reply({
        error: "Invalid audit history filters.",
      }, 400);
    }

    const input = parsed.data;

    if (input.from && input.to && input.from > input.to) {
      return reply({
        error: "Start date cannot be later than end date.",
      }, 400);
    }

    const where: Prisma.HotelGroupAuditEventWhereInput = {};

    if (input.eventType) {
      where.eventType = input.eventType;
    }

    if (input.targetType) {
      where.targetType = input.targetType;
    }

    if (input.actorId) {
      where.actorId = input.actorId;
    }
    if (input.actorSearch) {
      where.actor = {
        is: {
          OR: [
            {
              fullName: {
                contains: input.actorSearch,
                mode: "insensitive",
              },
            },
            {
              email: {
                contains: input.actorSearch,
                mode: "insensitive",
              },
            },
          ],
        },
      };
    }

    if (input.targetId) {
      where.targetId = input.targetId;
    }
    if (input.groupId) {
      where.OR = [
        {
          targetType: "HOTEL_GROUP",
          targetId: input.groupId,
        },
        {
          targetType: "HOTEL",
          OR: [
            {
              previousValues: {
                path: ["hotelGroupId"],
                equals: input.groupId,
              },
            },
            {
              newValues: {
                path: ["hotelGroupId"],
                equals: input.groupId,
              },
            },
          ],
        },
      ];
    }

    if (input.targetName) {
      where.targetName = {
        contains: input.targetName,
        mode: "insensitive",
      };
    }

    if (input.from || input.to) {
      where.createdAt = {
        ...(input.from
          ? { gte: new Date(`${input.from}T00:00:00.000Z`) }
          : {}),
        ...(input.to
          ? { lte: new Date(`${input.to}T23:59:59.999Z`) }
          : {}),
      };
    }

    const events = await db.hotelGroupAuditEvent.findMany({
      where,
      orderBy: [
        { createdAt: "desc" },
        { id: "desc" },
      ],
      skip: (input.page - 1) * input.pageSize,
      take: input.pageSize + 1,
      select: {
        id: true,
        actorId: true,
        eventType: true,
        targetType: true,
        targetId: true,
        targetName: true,
        previousValues: true,
        newValues: true,
        createdAt: true,
        actor: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
    });

    const hasMore = events.length > input.pageSize;

    return reply({
      events: events.slice(0, input.pageSize),
      page: input.page,
      pageSize: input.pageSize,
      hasMore,
      readOnly: true,
    });

  } catch (error) {
    console.error(
      "HOTEL_GROUP_AUDIT_READ_ERROR",
      error instanceof Error ? error.name : "UnknownError",
    );

    return reply({
      error: "Could not retrieve Hotel Group audit history.",
    }, 500);
  }
}