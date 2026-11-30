import "server-only";

import { db } from "@/lib/db";

export async function loadAccountingUploadOptions() {
  const [
    suppliers,
    tours,
    bookings,
    departures,
    bankAccounts,
  ] = await Promise.all([
    db.supplier.findMany({
      where: {
        status: "ACTIVE",
      },

      orderBy: {
        name: "asc",
      },

      select: {
        id: true,
        name: true,
      },
    }),

    db.tour.findMany({
      orderBy: {
        title: "asc",
      },

      select: {
        id: true,
        title: true,
        tourCode: true,
      },
    }),

    db.booking.findMany({
      orderBy: {
        createdAt: "desc",
      },

      take: 200,

      select: {
        id: true,
        bookingReference: true,
        bookingDisplayCode: true,
        groupName: true,
      },
    }),

    db.departureDate.findMany({
      orderBy: {
        date: "desc",
      },

      take: 200,

      select: {
        id: true,
        date: true,

        tour: {
          select: {
            title: true,
          },
        },
      },
    }),

    db.bankAccount.findMany({
      where: {
        isActive: true,
        currency: "EUR",
      },

      orderBy: {
        name: "asc",
      },

      select: {
        id: true,
        name: true,
        currency: true,
      },
    }),
  ]);

  return { suppliers, tours, bookings, bankAccounts, departures: departures.map((departure) => ({
    ...departure, date: departure.date.toISOString(),
  })) };
}

export type AccountingUploadOptions = Awaited<ReturnType<typeof loadAccountingUploadOptions>>;
