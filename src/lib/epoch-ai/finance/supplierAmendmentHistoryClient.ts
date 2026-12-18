import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const field = z.enum(["legalName", "taxNumber", "address", "postalCode", "website", "email", "phone"]);
const method = z.enum(["OFFICIAL_REGISTRY", "OFFICIAL_REGISTRATION_DOCUMENT", "OFFICIAL_WEBSITE", "DIRECT_SUPPLIER_CONFIRMATION"]);
const event = z.object({
  eventId: id, proposalId: id, fieldName: field, previousValue: z.string().nullable(),
  newValue: z.string().min(1).max(500), actorId: id, actorName: z.string().nullable(),
  createdAt: z.string().datetime(), sourceType: z.literal("SUPPLIER_CONTRACT"),
  sourceContractId: id, sourceReference: z.string().nullable(), sourceLine: z.number().int().min(1).max(250),
  sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  verificationMethod: method, verificationReference: z.string().min(1).max(500),
  verificationStatus: z.literal("ADMIN_VERIFIED"),
}).strict();
const locked = z.object({
  supplierId: id, writeEnabled: z.literal(false), historyAvailable: z.literal(false),
  events: z.array(event).length(0), nextCursor: z.null(),
}).strict();
const available = z.object({
  supplierId: id, writeEnabled: z.literal(true), historyAvailable: z.literal(true),
  events: z.array(event).max(25), nextCursor: id.nullable(),
}).strict().refine(data => {
  const ids = data.events.map(e => e.eventId);
  return new Set(ids).size === ids.length &&
    (!data.nextCursor || (ids.length === 25 && data.nextCursor === ids[ids.length - 1]));
});
export type SupplierAmendmentHistory = z.infer<typeof locked> | z.infer<typeof available>;

export function parseSupplierAmendmentHistory(value: unknown, supplierId: string): SupplierAmendmentHistory | null {
  const parsed = z.union([locked, available]).safeParse(value);
  return parsed.success && parsed.data.supplierId === supplierId ? parsed.data : null;
}

const applied = z.object({
  ok: z.literal(true), supplierId: id, fieldName: field, proposalId: id,
  eventId: id, updatedAt: z.string().datetime(), automaticAction: z.literal(false),
  independentVerificationPerformedBySystem: z.literal(false),
}).strict();

export function parseSupplierAmendmentApplied(value: unknown, supplierId: string, fieldName: string) {
  const parsed = applied.safeParse(value);
  return parsed.success && parsed.data.supplierId === supplierId && parsed.data.fieldName === fieldName
    ? parsed.data : null;
}
