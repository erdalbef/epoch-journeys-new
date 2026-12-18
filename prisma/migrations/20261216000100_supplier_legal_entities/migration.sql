-- DRAFT ONLY: separate supplier legal entities. No backfill or existing-table DDL.
BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TYPE "SupplierLegalEntityRecordStatus" AS ENUM ('DRAFT', 'VERIFIED', 'RETIRED');

CREATE TYPE "SupplierLegalEntityRole" AS ENUM ('CONTRACTING', 'INVOICING', 'PAYMENT_BENEFICIARY');

CREATE TYPE "SupplierLegalEntityTaxKind" AS ENUM ('VAT', 'OTHER_TAX_ID');

CREATE TYPE "SupplierLegalEntityVerificationMethod" AS ENUM ('OFFICIAL_REGISTRY', 'OFFICIAL_REGISTRATION_DOCUMENT', 'VERIFIED_COMMERCIAL_DOCUMENT', 'INDEPENDENT_SUPPLIER_CONFIRMATION', 'INDEPENDENT_PAYMENT_VERIFICATION');

CREATE TYPE "SupplierLegalEntityAuditTarget" AS ENUM ('ENTITY', 'TAX_REGISTRATION', 'ROLE_ASSIGNMENT');

CREATE TYPE "SupplierLegalEntityAuditAction" AS ENUM ('CREATED', 'VERIFIED', 'AMENDED', 'RETIRED');

CREATE TABLE "SupplierLegalEntity" (
    "id" TEXT NOT NULL,
    "legalName" VARCHAR(250) NOT NULL,
    "registrationCountryCode" VARCHAR(2),
    "companyRegistrationNumber" VARCHAR(100),
    "registeredAddress" VARCHAR(500),
    "registeredCity" VARCHAR(120),
    "registeredPostalCode" VARCHAR(40),
    "registeredCountryCode" VARCHAR(2),
    "invoiceAddress" VARCHAR(500),
    "invoiceCity" VARCHAR(120),
    "invoicePostalCode" VARCHAR(40),
    "invoiceCountryCode" VARCHAR(2),
    "status" "SupplierLegalEntityRecordStatus" NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT NOT NULL,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMPTZ(6),
    "verificationMethod" "SupplierLegalEntityVerificationMethod",
    "verificationReference" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "SupplierLegalEntity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SupplierLegalEntityTaxRegistration" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "jurisdictionCode" VARCHAR(2) NOT NULL,
    "taxKind" "SupplierLegalEntityTaxKind" NOT NULL,
    "taxNumber" VARCHAR(120) NOT NULL,
    "normalizedNumber" VARCHAR(120) NOT NULL,
    "status" "SupplierLegalEntityRecordStatus" NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT NOT NULL,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMPTZ(6),
    "verificationMethod" "SupplierLegalEntityVerificationMethod",
    "verificationReference" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "SupplierLegalEntityTaxRegistration_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SupplierLegalEntityRoleAssignment" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "role" "SupplierLegalEntityRole" NOT NULL,
    "status" "SupplierLegalEntityRecordStatus" NOT NULL DEFAULT 'DRAFT',
    "createdById" TEXT NOT NULL,
    "verifiedById" TEXT,
    "verifiedAt" TIMESTAMPTZ(6),
    "verificationMethod" "SupplierLegalEntityVerificationMethod",
    "verificationReference" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "SupplierLegalEntityRoleAssignment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SupplierLegalEntityAuditEvent" (
    "id" TEXT NOT NULL,
    "legalEntityId" TEXT NOT NULL,
    "taxRegistrationId" TEXT,
    "roleAssignmentId" TEXT,
    "actorId" TEXT NOT NULL,
    "target" "SupplierLegalEntityAuditTarget" NOT NULL,
    "action" "SupplierLegalEntityAuditAction" NOT NULL,
    "previousValues" JSONB,
    "newValues" JSONB,
    "sourceCommercialEvidenceId" TEXT,
    "sourceContractId" TEXT,
    "sourceFinanceDocumentId" TEXT,
    "sourceReference" VARCHAR(500),
    "sourceFingerprint" VARCHAR(64),
    "verificationMethod" "SupplierLegalEntityVerificationMethod",
    "verificationReference" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SupplierLegalEntityAuditEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SLE_legal_name_idx" ON "SupplierLegalEntity" ("legalName");

CREATE INDEX "SLE_registration_idx" ON "SupplierLegalEntity" ("registrationCountryCode", "companyRegistrationNumber");

CREATE INDEX "SLE_status_idx" ON "SupplierLegalEntity" ("status");

CREATE INDEX "SLE_created_by_idx" ON "SupplierLegalEntity" ("createdById");

CREATE INDEX "SLE_verified_by_idx" ON "SupplierLegalEntity" ("verifiedById");

CREATE UNIQUE INDEX "SLETax_identity_key" ON "SupplierLegalEntityTaxRegistration" ("jurisdictionCode", "taxKind", "normalizedNumber");

CREATE INDEX "SLETax_entity_status_idx" ON "SupplierLegalEntityTaxRegistration" ("legalEntityId", "status");

CREATE INDEX "SLETax_created_by_idx" ON "SupplierLegalEntityTaxRegistration" ("createdById");

CREATE INDEX "SLETax_verified_by_idx" ON "SupplierLegalEntityTaxRegistration" ("verifiedById");

CREATE UNIQUE INDEX "SLERole_entity_role_key" ON "SupplierLegalEntityRoleAssignment" ("supplierId", "legalEntityId", "role");

CREATE INDEX "SLERole_supplier_role_idx" ON "SupplierLegalEntityRoleAssignment" ("supplierId", "role", "status");

CREATE INDEX "SLERole_entity_status_idx" ON "SupplierLegalEntityRoleAssignment" ("legalEntityId", "status");

CREATE INDEX "SLERole_created_by_idx" ON "SupplierLegalEntityRoleAssignment" ("createdById");

CREATE INDEX "SLERole_verified_by_idx" ON "SupplierLegalEntityRoleAssignment" ("verifiedById");

CREATE INDEX "SLEAudit_entity_time_idx" ON "SupplierLegalEntityAuditEvent" ("legalEntityId", "createdAt");

CREATE INDEX "SLEAudit_tax_time_idx" ON "SupplierLegalEntityAuditEvent" ("taxRegistrationId", "createdAt");

CREATE INDEX "SLEAudit_role_time_idx" ON "SupplierLegalEntityAuditEvent" ("roleAssignmentId", "createdAt");

CREATE INDEX "SLEAudit_actor_time_idx" ON "SupplierLegalEntityAuditEvent" ("actorId", "createdAt");

CREATE INDEX "SLEAudit_commercial_idx" ON "SupplierLegalEntityAuditEvent" ("sourceCommercialEvidenceId");

CREATE INDEX "SLEAudit_contract_idx" ON "SupplierLegalEntityAuditEvent" ("sourceContractId");

CREATE INDEX "SLEAudit_document_idx" ON "SupplierLegalEntityAuditEvent" ("sourceFinanceDocumentId");

ALTER TABLE "SupplierLegalEntity" ADD CONSTRAINT "SLE_created_by_fk" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntity" ADD CONSTRAINT "SLE_verified_by_fk" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityTaxRegistration" ADD CONSTRAINT "SLETax_entity_fk" FOREIGN KEY ("legalEntityId") REFERENCES "SupplierLegalEntity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityTaxRegistration" ADD CONSTRAINT "SLETax_created_by_fk" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityTaxRegistration" ADD CONSTRAINT "SLETax_verified_by_fk" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityRoleAssignment" ADD CONSTRAINT "SLERole_supplier_fk" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityRoleAssignment" ADD CONSTRAINT "SLERole_entity_fk" FOREIGN KEY ("legalEntityId") REFERENCES "SupplierLegalEntity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityRoleAssignment" ADD CONSTRAINT "SLERole_created_by_fk" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityRoleAssignment" ADD CONSTRAINT "SLERole_verified_by_fk" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityAuditEvent" ADD CONSTRAINT "SLEAudit_entity_fk" FOREIGN KEY ("legalEntityId") REFERENCES "SupplierLegalEntity"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityAuditEvent" ADD CONSTRAINT "SLEAudit_tax_fk" FOREIGN KEY ("taxRegistrationId") REFERENCES "SupplierLegalEntityTaxRegistration"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityAuditEvent" ADD CONSTRAINT "SLEAudit_role_fk" FOREIGN KEY ("roleAssignmentId") REFERENCES "SupplierLegalEntityRoleAssignment"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityAuditEvent" ADD CONSTRAINT "SLEAudit_actor_fk" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityAuditEvent" ADD CONSTRAINT "SLEAudit_commercial_fk" FOREIGN KEY ("sourceCommercialEvidenceId") REFERENCES "SupplierCommercialEvidence"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityAuditEvent" ADD CONSTRAINT "SLEAudit_contract_fk" FOREIGN KEY ("sourceContractId") REFERENCES "SupplierContract"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierLegalEntityAuditEvent" ADD CONSTRAINT "SLEAudit_document_fk" FOREIGN KEY ("sourceFinanceDocumentId") REFERENCES "FinanceDocument"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Additional database guards for the new models only.
-- These constraints do not modify or backfill any existing supplier, contract, payable or group.
ALTER TABLE "SupplierLegalEntity" ADD CONSTRAINT "SLE_name_nonblank"
CHECK (btrim("legalName") <> '');

ALTER TABLE "SupplierLegalEntity" ADD CONSTRAINT "SLE_country_codes"
CHECK (
  ("registrationCountryCode" IS NULL OR "registrationCountryCode" ~ '^[A-Z]{2}$')
  AND ("registeredCountryCode" IS NULL OR "registeredCountryCode" ~ '^[A-Z]{2}$')
  AND ("invoiceCountryCode" IS NULL OR "invoiceCountryCode" ~ '^[A-Z]{2}$')
);

ALTER TABLE "SupplierLegalEntityTaxRegistration" ADD CONSTRAINT "SLETax_canonical_identity"
CHECK (
  "jurisdictionCode" ~ '^[A-Z]{2}$'
  AND "normalizedNumber" ~ '^[A-Z0-9]+$'
  AND "normalizedNumber" = CASE
    WHEN "taxKind" = 'VAT' AND left(upper(regexp_replace(btrim("taxNumber"), '[[:space:].-]', '', 'g')), 2) = "jurisdictionCode"
      THEN substr(upper(regexp_replace(btrim("taxNumber"), '[[:space:].-]', '', 'g')), 3)
    ELSE upper(regexp_replace(btrim("taxNumber"), '[[:space:].-]', '', 'g'))
  END
);

-- The verification tuple is all-or-nothing; draft records cannot present themselves as verified.
ALTER TABLE "SupplierLegalEntity" ADD CONSTRAINT "SLE_verification_tuple"
CHECK (
  (("status" IN ('DRAFT','RETIRED')) AND "verifiedById" IS NULL AND "verifiedAt" IS NULL
    AND "verificationMethod" IS NULL AND "verificationReference" IS NULL)
  OR
  (("status" IN ('VERIFIED','RETIRED')) AND "verifiedById" IS NOT NULL AND "verifiedAt" IS NOT NULL
    AND "verificationMethod" IS NOT NULL AND "verificationMethod" IN ('OFFICIAL_REGISTRY','OFFICIAL_REGISTRATION_DOCUMENT')
    AND "verificationReference" IS NOT NULL AND btrim("verificationReference") <> ''
    AND "registrationCountryCode" IS NOT NULL)
);

ALTER TABLE "SupplierLegalEntityTaxRegistration" ADD CONSTRAINT "SLETax_verification_tuple"
CHECK (
  (("status" IN ('DRAFT','RETIRED')) AND "verifiedById" IS NULL AND "verifiedAt" IS NULL
    AND "verificationMethod" IS NULL AND "verificationReference" IS NULL)
  OR
  (("status" IN ('VERIFIED','RETIRED')) AND "verifiedById" IS NOT NULL AND "verifiedAt" IS NOT NULL
    AND "verificationMethod" IS NOT NULL AND "verificationMethod" IN ('OFFICIAL_REGISTRY','OFFICIAL_REGISTRATION_DOCUMENT')
    AND "verificationReference" IS NOT NULL AND btrim("verificationReference") <> '')
);

ALTER TABLE "SupplierLegalEntityRoleAssignment" ADD CONSTRAINT "SLERole_verification_tuple"
CHECK (
  (("status" IN ('DRAFT','RETIRED')) AND "verifiedById" IS NULL AND "verifiedAt" IS NULL
    AND "verificationMethod" IS NULL AND "verificationReference" IS NULL)
  OR
  (("status" IN ('VERIFIED','RETIRED')) AND "verifiedById" IS NOT NULL AND "verifiedAt" IS NOT NULL
    AND "verificationMethod" IS NOT NULL AND "verificationReference" IS NOT NULL
    AND btrim("verificationReference") <> ''
    AND (
      ("role" IN ('CONTRACTING','INVOICING') AND "verificationMethod" IN ('VERIFIED_COMMERCIAL_DOCUMENT','INDEPENDENT_SUPPLIER_CONFIRMATION'))
      OR ("role" = 'PAYMENT_BENEFICIARY' AND "verificationMethod" = 'INDEPENDENT_PAYMENT_VERIFICATION')
    ))
);

ALTER TABLE "SupplierLegalEntityAuditEvent" ADD CONSTRAINT "SLEAudit_target_fields"
CHECK (
  ("target" = 'ENTITY' AND "taxRegistrationId" IS NULL AND "roleAssignmentId" IS NULL)
  OR ("target" = 'TAX_REGISTRATION' AND "taxRegistrationId" IS NOT NULL AND "roleAssignmentId" IS NULL)
  OR ("target" = 'ROLE_ASSIGNMENT' AND "taxRegistrationId" IS NULL AND "roleAssignmentId" IS NOT NULL)
);

ALTER TABLE "SupplierLegalEntityAuditEvent" ADD CONSTRAINT "SLEAudit_snapshot_shape"
CHECK (
  "newValues" IS NOT NULL AND jsonb_typeof("newValues") = 'object'
  AND (
    ("action" = 'CREATED' AND "previousValues" IS NULL)
    OR ("action" <> 'CREATED' AND "previousValues" IS NOT NULL AND jsonb_typeof("previousValues") = 'object')
  )
);

ALTER TABLE "SupplierLegalEntityAuditEvent" ADD CONSTRAINT "SLEAudit_source_fingerprint"
CHECK ("sourceFingerprint" IS NULL OR "sourceFingerprint" ~ '^[0-9a-f]{64}$');

ALTER TABLE "SupplierLegalEntityAuditEvent" ADD CONSTRAINT "SLEAudit_verified_evidence"
CHECK (
  "action" <> 'VERIFIED'
  OR (
    "verificationMethod" IS NOT NULL
    AND "verificationReference" IS NOT NULL AND btrim("verificationReference") <> ''
    AND (
      "sourceCommercialEvidenceId" IS NOT NULL
      OR "sourceContractId" IS NOT NULL
      OR "sourceFinanceDocumentId" IS NOT NULL
      OR ("sourceReference" IS NOT NULL AND btrim("sourceReference") <> '')
    )
  )
);

-- Entity identity and role/tax identity are different assertions.
-- The future approval service must verify both and write the event atomically.
CREATE FUNCTION "check_supplier_legal_entity_audit_target"()
RETURNS trigger AS $$
DECLARE
  target_entity TEXT;
  target_status "SupplierLegalEntityRecordStatus";
  target_verifier TEXT;
  target_method "SupplierLegalEntityVerificationMethod";
  target_reference TEXT;
BEGIN
  IF NEW."target" = 'TAX_REGISTRATION' THEN
    SELECT "legalEntityId", "status", "verifiedById", "verificationMethod", "verificationReference"
      INTO target_entity, target_status, target_verifier, target_method, target_reference
      FROM "SupplierLegalEntityTaxRegistration" WHERE "id" = NEW."taxRegistrationId";
  ELSIF NEW."target" = 'ROLE_ASSIGNMENT' THEN
    SELECT "legalEntityId", "status", "verifiedById", "verificationMethod", "verificationReference"
      INTO target_entity, target_status, target_verifier, target_method, target_reference
      FROM "SupplierLegalEntityRoleAssignment" WHERE "id" = NEW."roleAssignmentId";
  ELSE
    SELECT "id", "status", "verifiedById", "verificationMethod", "verificationReference"
      INTO target_entity, target_status, target_verifier, target_method, target_reference
      FROM "SupplierLegalEntity" WHERE "id" = NEW."legalEntityId";
  END IF;
  IF target_entity IS DISTINCT FROM NEW."legalEntityId" THEN
    RAISE EXCEPTION 'Supplier legal entity audit target mismatch' USING ERRCODE = '23514';
  END IF;
  IF NEW."action" = 'VERIFIED' AND (
    target_status IS DISTINCT FROM 'VERIFIED'::"SupplierLegalEntityRecordStatus"
    OR target_verifier IS DISTINCT FROM NEW."actorId"
    OR target_method IS DISTINCT FROM NEW."verificationMethod"
    OR target_reference IS DISTINCT FROM NEW."verificationReference"
  ) THEN
    RAISE EXCEPTION 'Supplier legal entity verification event does not match verified target' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SLEAudit_target_guard"
BEFORE INSERT ON "SupplierLegalEntityAuditEvent"
FOR EACH ROW EXECUTE FUNCTION "check_supplier_legal_entity_audit_target"();

CREATE FUNCTION "prevent_supplier_legal_entity_audit_mutation"()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Supplier legal entity audit events are immutable' USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SLEAudit_immutable"
BEFORE UPDATE OR DELETE ON "SupplierLegalEntityAuditEvent"
FOR EACH ROW EXECUTE FUNCTION "prevent_supplier_legal_entity_audit_mutation"();

CREATE TRIGGER "SLEAudit_no_truncate"
BEFORE TRUNCATE ON "SupplierLegalEntityAuditEvent"
FOR EACH STATEMENT EXECUTE FUNCTION "prevent_supplier_legal_entity_audit_mutation"();

COMMIT;
