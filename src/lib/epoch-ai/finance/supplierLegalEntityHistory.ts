import { z } from "zod";
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const date = z.string().datetime();
const status = z.enum(["DRAFT","VERIFIED","RETIRED"]);
const role = z.object({
  roleAssignmentId: id, legalEntityId: id, role: z.enum(["CONTRACTING","INVOICING","PAYMENT_BENEFICIARY"]),
  roleStatus: status, entityStatus: status, legalName: z.string().min(1).max(250),
  invoiceAddress: z.string().max(500).nullable(), invoicePostalCode: z.string().max(40).nullable(),
  createdAt: date,
}).strict();
const tax = z.object({ taxRegistrationId: id, legalEntityId: id, jurisdictionCode: z.string().regex(/^[A-Z]{2}$/),
  taxKind: z.enum(["VAT","OTHER_TAX_ID"]), taxNumber: z.string().max(120), status }).strict();
const event = z.object({
  eventId: id, legalEntityId: id, roleAssignmentId: id.nullable(),
  target: z.enum(["ENTITY","TAX_REGISTRATION","ROLE_ASSIGNMENT"]), action: z.enum(["CREATED","VERIFIED","AMENDED","RETIRED"]),
  actorId: id, actorName: z.string().nullable(), createdAt: date, sourceContractId: id.nullable(),
  officialVerificationReference: z.string().min(1).max(500).nullable(),
  sourceReference: z.string().max(500).nullable(), sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
}).strict();
export const supplierLegalEntityHistorySchema = z.object({
  ok: z.literal(true), supplierId: id, roles: z.array(role).max(20), taxes: z.array(tax).max(60),
  events: z.array(event).max(100), truncated: z.boolean(), automaticAction: z.literal(false),
}).strict().refine(data => {
  const ids = new Set(data.roles.map(r=>r.legalEntityId));
  const roles = new Map(data.roles.map(r=>[r.roleAssignmentId, r.legalEntityId]));
  return roles.size === data.roles.length &&
    new Set(data.taxes.map(t=>t.taxRegistrationId)).size === data.taxes.length &&
    new Set(data.events.map(e=>e.eventId)).size === data.events.length &&
    data.taxes.every(t=>ids.has(t.legalEntityId)) &&
    data.events.every(e=>ids.has(e.legalEntityId) && (e.target === "ROLE_ASSIGNMENT" ? !!e.roleAssignmentId && roles.get(e.roleAssignmentId) === e.legalEntityId : e.roleAssignmentId === null) &&
      (e.sourceContractId !== null || e.sourceReference === null && e.sourceFingerprint === null) &&
      (e.officialVerificationReference===null || e.action==="VERIFIED" && e.target!=="ROLE_ASSIGNMENT" && e.sourceContractId===null));
});
export type SupplierLegalEntityHistory = z.infer<typeof supplierLegalEntityHistorySchema>;
