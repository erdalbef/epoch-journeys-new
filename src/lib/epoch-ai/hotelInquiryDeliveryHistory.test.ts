import { describe, expect, it, vi } from "vitest";
import { bounceReplacementEventKey } from "./hotelBounceReplacementCore";
import { loadHotelInquiryDeliveryHistory } from "./hotelInquiryDeliveryHistory";
import { supplierEventKey, supplierStayEventKey } from "./hotelSupplierSendSafety";

const original = { id: "original", tourId: "tour", supplierId: "hotel", destination: "Helsinki",
  checkIn: "2027-09-03", checkOut: "2027-09-04", rooms: 20 };
const laterDraft = {...original, id: "later"};
const anotherStay = {...original, id: "another", checkOut: "2027-09-05"};
const stayKey = supplierStayEventKey(original);
const delivered = {type: "email.delivered", occurredAt: new Date("2026-11-25T10:20:00Z")};

function client(attempts: object[], linkedEvents: object[], pendingEvents: object[] = []) {
  return {
    epochEmailOutbox: {findMany: vi.fn().mockResolvedValue(attempts)},
    epochSupplierDeliveryEvent: {findMany: vi.fn().mockResolvedValue(linkedEvents)},
    epochSupplierWebhookInbox: {findMany: vi.fn().mockResolvedValue(pendingEvents)},
  };
}

describe("Hotel Inquiry History delivery attribution", () => {
  it("shows delivery on the exact approved inquiry and distinguishes a different version", async () => {
    const db = client([{
      id: "outbox", eventKey: stayKey, targetUrl: "supplier:hotel-inquiry:original",
      status: "ACCEPTED", providerMessageId: "provider",
    }], [{...delivered, outboxId: "outbox"}]);

    const history = await loadHotelInquiryDeliveryHistory(db, [laterDraft, original, anotherStay]);
    expect(history.get(original.id)).toMatchObject({
      attempts: [{code: "DELIVERED_REPORTED", deliveredAt: "2026-11-25T10:20:00.000Z", providerMessageId: "provider"}],
      otherVersionAttempt: false,
    });
    expect(history.get(laterDraft.id)).toEqual({attempts: [], otherVersionAttempt: true});
    expect(history.get(anotherStay.id)).toEqual({attempts: [], otherVersionAttempt: false});
  });

  it("tracks a legacy bounce and its approved replacement as separate attempts", async () => {
    const db = client([
      {id: "legacy", eventKey: supplierEventKey(original.id), targetUrl: "supplier:hotel-inquiry:original",
        status: "ACCEPTED", providerMessageId: "first"},
      {id: "replacement", eventKey: bounceReplacementEventKey(stayKey), targetUrl: "supplier:hotel-inquiry:later",
        status: "ACCEPTED", providerMessageId: "second"},
      {id: "other", eventKey: supplierEventKey(anotherStay.id), targetUrl: "supplier:hotel-inquiry:another",
        status: "ACCEPTED", providerMessageId: "third"},
    ], [
      {...delivered, outboxId: "legacy"},
      {...delivered, outboxId: "legacy", type: "email.bounced"},
    ], [{...delivered, providerMessageId: "second"}]);

    const history = await loadHotelInquiryDeliveryHistory(db, [original, laterDraft, anotherStay]);
    expect(history.get(original.id)).toMatchObject({attempts: [{code: "DELIVERY_PROBLEM", deliveredAt: null}], otherVersionAttempt: true});
    expect(history.get(laterDraft.id)).toMatchObject({attempts: [{code: "DELIVERED_REPORTED", providerMessageId: "second"}], otherVersionAttempt: true});
    expect(history.get(anotherStay.id)).toMatchObject({attempts: [{code: "PROVIDER_ACCEPTED", deliveredAt: null}]});
  });
});
