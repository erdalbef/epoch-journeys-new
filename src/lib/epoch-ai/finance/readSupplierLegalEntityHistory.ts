import "server-only";
import { db } from "@/lib/db";
import { supplierLegalEntityHistorySchema } from "./supplierLegalEntityHistory";

const fail = (code: string) => ({ ok: false as const, code, writeEnabled: false as const });

// Single bounded, parameterized, supplier-scoped SELECT. No register/verify action.
export async function readSupplierLegalEntityHistory(supplierId: string) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(supplierId)) return fail("INVALID_EVIDENCE");
  const rows = await db.$queryRaw<{ supplierExists: boolean; roles: unknown[]; taxes: unknown[]; events: unknown[]; rolesTruncated: boolean }[]>`
    WITH role_rows AS (
      SELECT r.id AS "roleAssignmentId",e.id AS "legalEntityId",r.role::text AS role,r.status::text AS "roleStatus",
        e.status::text AS "entityStatus",e."legalName",e."invoiceAddress",e."invoicePostalCode",
        to_char(r."createdAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
      FROM "SupplierLegalEntityRoleAssignment" r JOIN "SupplierLegalEntity" e ON e.id=r."legalEntityId"
      WHERE r."supplierId"=${supplierId} ORDER BY r."createdAt" DESC,r.id LIMIT 21
    ), shown_roles AS (
      SELECT * FROM role_rows ORDER BY "createdAt" DESC,"roleAssignmentId" LIMIT 20
    ), tax_rows AS (
      SELECT t.id AS "taxRegistrationId",t."legalEntityId",t."jurisdictionCode",t."taxKind"::text AS "taxKind",t."taxNumber",t.status::text AS status
      FROM "SupplierLegalEntityTaxRegistration" t WHERE t."legalEntityId" IN (SELECT "legalEntityId" FROM shown_roles)
      ORDER BY t."legalEntityId",t.id LIMIT 61
    ), audit_rows AS (
      SELECT a.id AS "eventId",a."legalEntityId",a."roleAssignmentId",a.target::text AS target,a.action::text AS action,
        a."actorId",u."fullName" AS "actorName",to_char(a."createdAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
        CASE WHEN a.action='VERIFIED' AND a.target IN ('ENTITY','TAX_REGISTRATION')
          AND a."verificationMethod"='OFFICIAL_REGISTRY' AND a."sourceContractId" IS NULL
          AND a."sourceCommercialEvidenceId" IS NULL AND a."sourceFinanceDocumentId" IS NULL
          THEN a."verificationReference" ELSE NULL END AS "officialVerificationReference",
        CASE WHEN c."supplierId"=${supplierId} THEN a."sourceContractId" ELSE NULL END AS "sourceContractId",
        CASE WHEN c."supplierId"=${supplierId} THEN a."sourceReference" ELSE NULL END AS "sourceReference",
        CASE WHEN c."supplierId"=${supplierId} THEN a."sourceFingerprint" ELSE NULL END AS "sourceFingerprint"
      FROM "SupplierLegalEntityAuditEvent" a JOIN "User" u ON u.id=a."actorId"
      LEFT JOIN "SupplierContract" c ON c.id=a."sourceContractId"
      WHERE a."legalEntityId" IN (SELECT "legalEntityId" FROM shown_roles)
        AND (a.target<>'ROLE_ASSIGNMENT' OR a."roleAssignmentId" IN (SELECT "roleAssignmentId" FROM shown_roles))
      ORDER BY a."createdAt" DESC,a.id LIMIT 101
    )
    SELECT EXISTS(SELECT 1 FROM "Supplier" WHERE id=${supplierId}) AS "supplierExists",
      COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x."createdAt" DESC,x."roleAssignmentId") FROM shown_roles x),'[]'::jsonb) AS roles,
      COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x."legalEntityId",x."taxRegistrationId") FROM tax_rows x),'[]'::jsonb) AS taxes,
      COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x."createdAt" DESC,x."eventId") FROM audit_rows x),'[]'::jsonb) AS events,
      (SELECT count(*) FROM role_rows)>20 AS "rolesTruncated"
  `;
  if (rows.length !== 1 || !rows[0].supplierExists) return fail("SUPPLIER_NOT_FOUND");
  const { roles, taxes, events, rolesTruncated } = rows[0];
  if (![roles, taxes, events].every(Array.isArray) || typeof rolesTruncated !== "boolean") return fail("INVALID_HISTORY_RESPONSE");
  const parsed = supplierLegalEntityHistorySchema.safeParse({ ok: true, supplierId, roles,
    taxes: taxes.slice(0,60), events: events.slice(0,100), truncated: rolesTruncated || taxes.length>60 || events.length>100, automaticAction:false });
  return parsed.success ? parsed.data : fail("INVALID_HISTORY_RESPONSE");
}
