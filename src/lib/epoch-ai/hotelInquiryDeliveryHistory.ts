import type { PrismaClient } from "@prisma/client";
import { bounceReplacementEventKey } from "./hotelBounceReplacementCore";
import { supplierDeliveryStateWithEvents, supplierEventKey, supplierStayEventKey } from "./hotelSupplierSendSafety";

type Inquiry = Parameters<typeof supplierStayEventKey>[0] & { id: string };
type Attempt = {
  id: string;
  eventKey: string;
  targetUrl: string;
  status: string;
  providerMessageId: string | null;
};
type DeliveryEvent = { type: string; occurredAt: Date };

function inquiryKeys(inquiry: Inquiry) {
  const stayKey = supplierStayEventKey(inquiry);
  return [supplierEventKey(inquiry.id), stayKey, bounceReplacementEventKey(stayKey)];
}

export function inquiryDeliveryHistory(
  inquiry: Inquiry,
  attempts: ReadonlyMap<string, Attempt>,
  events: ReadonlyMap<string, DeliveryEvent[]>,
  otherVersionAttempt = false,
) {
  const target = `supplier:hotel-inquiry:${inquiry.id}`;
  const entries = inquiryKeys(inquiry).flatMap(key => {
    const attempt = attempts.get(key);
    return attempt ? [attempt] : [];
  });
  const exact = entries.filter(attempt =>
    attempt.eventKey === supplierEventKey(inquiry.id) || attempt.targetUrl === target);

  return {
    attempts: exact.map(attempt => {
      const evidence = events.get(attempt.id) ?? [];
      const state = supplierDeliveryStateWithEvents(attempt, evidence);
      const deliveredAt = state.delivered ? evidence
        .filter(event => event.type === "email.delivered")
        .map(event => event.occurredAt.toISOString()).sort()[0] ?? null : null;
      return { ...state, deliveredAt, providerMessageId: attempt.providerMessageId };
    }),
    otherVersionAttempt: otherVersionAttempt || entries.some(attempt => !exact.includes(attempt)),
  };
}

export async function loadHotelInquiryDeliveryHistory(
  db: {
    epochEmailOutbox: Pick<PrismaClient["epochEmailOutbox"], "findMany">;
    epochSupplierDeliveryEvent: Pick<PrismaClient["epochSupplierDeliveryEvent"], "findMany">;
    epochSupplierWebhookInbox: Pick<PrismaClient["epochSupplierWebhookInbox"], "findMany">;
  },
  inquiries: Inquiry[],
) {
  if (!inquiries.length) return new Map<string, ReturnType<typeof inquiryDeliveryHistory>>();
  const eventKeys = [...new Set(inquiries.flatMap(inquiryKeys))];
  const rows = await db.epochEmailOutbox.findMany({
    where: { eventKey: { in: eventKeys } },
    select: { id: true, eventKey: true, targetUrl: true, status: true, providerMessageId: true },
  });
  const ids = rows.map(row => row.id);
  const providerIds = rows.flatMap(row => row.providerMessageId ? [row.providerMessageId] : []);
  const [linkedEvents, pendingEvents] = await Promise.all([
    ids.length ? db.epochSupplierDeliveryEvent.findMany({
      where: { outboxId: { in: ids } },
      select: { outboxId: true, type: true, occurredAt: true },
    }) : [],
    providerIds.length ? db.epochSupplierWebhookInbox.findMany({
      where: { providerMessageId: { in: providerIds } },
      select: { providerMessageId: true, type: true, occurredAt: true },
    }) : [],
  ]);
  const attempts = new Map(rows.map(row => [row.eventKey, row]));
  const outboxByMessage = new Map(rows.flatMap(row => row.providerMessageId ? [[row.providerMessageId, row.id] as const] : []));
  const events = new Map<string, DeliveryEvent[]>();
  const addEvent = (outboxId: string, event: DeliveryEvent) => {
    const evidence = events.get(outboxId) ?? [];
    evidence.push(event);
    events.set(outboxId, evidence);
  };
  for (const event of linkedEvents) addEvent(event.outboxId, event);
  for (const event of pendingEvents) {
    const id = outboxByMessage.get(event.providerMessageId);
    if (id) addEvent(id, event);
  }
  const legacyAttemptsByStay = new Map<string, string[]>();
  for (const inquiry of inquiries) {
    if (!attempts.has(supplierEventKey(inquiry.id))) continue;
    const stayKey = supplierStayEventKey(inquiry);
    const versions = legacyAttemptsByStay.get(stayKey) ?? [];
    versions.push(inquiry.id);
    legacyAttemptsByStay.set(stayKey, versions);
  }
  return new Map(inquiries.map(inquiry => [
    inquiry.id,
    inquiryDeliveryHistory(inquiry, attempts, events,
      legacyAttemptsByStay.get(supplierStayEventKey(inquiry))?.some(id => id !== inquiry.id)),
  ]));
}
