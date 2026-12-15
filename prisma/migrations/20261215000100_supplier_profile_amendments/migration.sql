BEGIN;

SET LOCAL lock_timeout = '5s';

-- CreateTable
CREATE TABLE "SupplierProfileAmendmentProposal" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "fieldName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "currentValue" TEXT,
    "candidateValues" JSONB NOT NULL,
    "selectedValue" TEXT,
    "sourceType" TEXT NOT NULL,
    "sourceContractId" TEXT,
    "sourceFinanceDocumentId" TEXT,
    "sourceUrl" TEXT,
    "sourceReference" TEXT,
    "sourceLine" INTEGER,
    "sourceFingerprint" TEXT NOT NULL,
    "verificationReference" TEXT,
    "verificationMethod" TEXT,
    "verificationStatus" TEXT NOT NULL DEFAULT 'NOT_VERIFIED',
    "expectedSupplierUpdatedAt" TIMESTAMPTZ(6) NOT NULL,
    "preparedById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMPTZ(6),
    "expiresAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "SupplierProfileAmendmentProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierProfileAmendmentEvent" (
    "id" TEXT NOT NULL,
    "proposalId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "fieldName" TEXT NOT NULL,
    "previousValue" TEXT,
    "newValue" TEXT,
    "previousStatus" TEXT,
    "newStatus" TEXT,
    "sourceType" TEXT NOT NULL,
    "sourceContractId" TEXT,
    "sourceFinanceDocumentId" TEXT,
    "sourceUrl" TEXT,
    "sourceReference" TEXT,
    "sourceLine" INTEGER,
    "sourceFingerprint" TEXT NOT NULL,
    "verificationReference" TEXT,
    "verificationMethod" TEXT,
    "verificationStatus" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierProfileAmendmentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SupplierProfileAmendmentProposal_supplierId_fieldName_statu_idx" ON "SupplierProfileAmendmentProposal"("supplierId", "fieldName", "status");

-- CreateIndex
CREATE INDEX "SupplierProfileAmendmentProposal_preparedById_createdAt_idx" ON "SupplierProfileAmendmentProposal"("preparedById", "createdAt");

-- CreateIndex
CREATE INDEX "SupplierProfileAmendmentProposal_sourceContractId_idx" ON "SupplierProfileAmendmentProposal"("sourceContractId");

-- CreateIndex
CREATE INDEX "SupplierProfileAmendmentProposal_sourceFinanceDocumentId_idx" ON "SupplierProfileAmendmentProposal"("sourceFinanceDocumentId");

-- CreateIndex
CREATE INDEX "SupplierProfileAmendmentProposal_expiresAt_idx" ON "SupplierProfileAmendmentProposal"("expiresAt");

-- CreateIndex
CREATE INDEX "SupplierProfileAmendmentEvent_supplierId_createdAt_idx" ON "SupplierProfileAmendmentEvent"("supplierId", "createdAt");

-- CreateIndex
CREATE INDEX "SupplierProfileAmendmentEvent_proposalId_createdAt_idx" ON "SupplierProfileAmendmentEvent"("proposalId", "createdAt");

-- CreateIndex
CREATE INDEX "SupplierProfileAmendmentEvent_actorId_createdAt_idx" ON "SupplierProfileAmendmentEvent"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "SupplierProfileAmendmentEvent_eventType_createdAt_idx" ON "SupplierProfileAmendmentEvent"("eventType", "createdAt");

-- CreateIndex
CREATE INDEX "SupplierProfileAmendmentEvent_sourceContractId_idx" ON "SupplierProfileAmendmentEvent"("sourceContractId");

-- CreateIndex
CREATE INDEX "SupplierProfileAmendmentEvent_sourceFinanceDocumentId_idx" ON "SupplierProfileAmendmentEvent"("sourceFinanceDocumentId");

-- AddForeignKey
ALTER TABLE "SupplierProfileAmendmentProposal" ADD CONSTRAINT "SupplierProfileAmendmentProposal_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierProfileAmendmentProposal" ADD CONSTRAINT "SupplierProfileAmendmentProposal_sourceContractId_fkey" FOREIGN KEY ("sourceContractId") REFERENCES "SupplierContract"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierProfileAmendmentProposal" ADD CONSTRAINT "SupplierProfileAmendmentProposal_sourceFinanceDocumentId_fkey" FOREIGN KEY ("sourceFinanceDocumentId") REFERENCES "FinanceDocument"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierProfileAmendmentProposal" ADD CONSTRAINT "SupplierProfileAmendmentProposal_preparedById_fkey" FOREIGN KEY ("preparedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierProfileAmendmentProposal" ADD CONSTRAINT "SupplierProfileAmendmentProposal_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierProfileAmendmentEvent" ADD CONSTRAINT "SupplierProfileAmendmentEvent_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "SupplierProfileAmendmentProposal"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierProfileAmendmentEvent" ADD CONSTRAINT "SupplierProfileAmendmentEvent_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierProfileAmendmentEvent" ADD CONSTRAINT "SupplierProfileAmendmentEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierProfileAmendmentEvent" ADD CONSTRAINT "SupplierProfileAmendmentEvent_sourceContractId_fkey" FOREIGN KEY ("sourceContractId") REFERENCES "SupplierContract"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierProfileAmendmentEvent" ADD CONSTRAINT "SupplierProfileAmendmentEvent_sourceFinanceDocumentId_fkey" FOREIGN KEY ("sourceFinanceDocumentId") REFERENCES "FinanceDocument"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "SupplierProfileAmendmentProposal"
ADD CONSTRAINT "SupplierProfileAmendmentProposal_evidence_check"
CHECK (
    "sourceContractId" IS NOT NULL
    OR "sourceFinanceDocumentId" IS NOT NULL
    OR "sourceUrl" IS NOT NULL
    OR "sourceReference" IS NOT NULL
);

ALTER TABLE "SupplierProfileAmendmentProposal"
ADD CONSTRAINT "SupplierProfileAmendmentProposal_https_check"
CHECK (
    "sourceUrl" IS NULL
    OR "sourceUrl" ~* '^https://'
);

CREATE FUNCTION "prevent_supplier_profile_amendment_event_mutation"()
RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'Supplier profile amendment events are immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SupplierProfileAmendmentEvent_immutable"
BEFORE UPDATE OR DELETE ON "SupplierProfileAmendmentEvent"
FOR EACH ROW
EXECUTE FUNCTION "prevent_supplier_profile_amendment_event_mutation"();

CREATE TRIGGER "SupplierProfileAmendmentEvent_no_truncate"
BEFORE TRUNCATE ON "SupplierProfileAmendmentEvent"
FOR EACH STATEMENT
EXECUTE FUNCTION "prevent_supplier_profile_amendment_event_mutation"();

ALTER TABLE "SupplierProfileAmendmentProposal"
ADD CONSTRAINT "SupplierAmendmentProposal_field_check"
CHECK (
    "fieldName" IN (
        'legalName', 'taxNumber', 'address',
        'postalCode', 'website', 'email', 'phone'
    )
);

ALTER TABLE "SupplierProfileAmendmentEvent"
ADD CONSTRAINT "SupplierAmendmentEvent_field_check"
CHECK (
    "fieldName" IN (
        'legalName', 'taxNumber', 'address',
        'postalCode', 'website', 'email', 'phone'
    )
);

ALTER TABLE "SupplierProfileAmendmentProposal"
ADD CONSTRAINT "SupplierAmendmentProposal_source_check"
CHECK (
    (
        "sourceType" = 'SUPPLIER_CONTRACT'
        AND "sourceContractId" IS NOT NULL
        AND "sourceFinanceDocumentId" IS NULL
    )
    OR
    (
        "sourceType" = 'FINANCE_DOCUMENT'
        AND "sourceFinanceDocumentId" IS NOT NULL
        AND "sourceContractId" IS NULL
    )
);

ALTER TABLE "SupplierProfileAmendmentEvent"
ADD CONSTRAINT "SupplierAmendmentEvent_source_check"
CHECK (
    (
        "sourceType" = 'SUPPLIER_CONTRACT'
        AND "sourceContractId" IS NOT NULL
        AND "sourceFinanceDocumentId" IS NULL
    )
    OR
    (
        "sourceType" = 'FINANCE_DOCUMENT'
        AND "sourceFinanceDocumentId" IS NOT NULL
        AND "sourceContractId" IS NULL
    )
);

ALTER TABLE "SupplierProfileAmendmentProposal"
ADD CONSTRAINT "SupplierAmendmentProposal_fingerprint_check"
CHECK ("sourceFingerprint" ~ '^[0-9a-f]{64}$');

ALTER TABLE "SupplierProfileAmendmentEvent"
ADD CONSTRAINT "SupplierAmendmentEvent_fingerprint_check"
CHECK ("sourceFingerprint" ~ '^[0-9a-f]{64}$');

ALTER TABLE "SupplierProfileAmendmentProposal"
ADD CONSTRAINT "SupplierAmendmentProposal_candidates_check"
CHECK (
    CASE
        WHEN jsonb_typeof("candidateValues") = 'array'
        THEN jsonb_array_length("candidateValues") BETWEEN 1 AND 5
        ELSE FALSE
    END
);

ALTER TABLE "SupplierProfileAmendmentProposal"
ADD CONSTRAINT "SupplierAmendmentProposal_line_check"
CHECK ("sourceLine" IS NULL OR "sourceLine" BETWEEN 1 AND 250);

ALTER TABLE "SupplierProfileAmendmentEvent"
ADD CONSTRAINT "SupplierAmendmentEvent_line_check"
CHECK ("sourceLine" IS NULL OR "sourceLine" BETWEEN 1 AND 250);

ALTER TABLE "SupplierProfileAmendmentProposal"
ADD CONSTRAINT "SupplierAmendmentProposal_approval_check"
CHECK (
    (
        "status" IN ('PENDING', 'REJECTED')
        AND "approvedById" IS NULL
        AND "approvedAt" IS NULL
        AND "selectedValue" IS NULL
        AND "verificationStatus" = 'NOT_VERIFIED'
    )
    OR
    (
        "status" = 'APPLIED'
        AND "approvedById" IS NOT NULL
        AND "approvedAt" IS NOT NULL
        AND "selectedValue" IS NOT NULL
        AND length(btrim("selectedValue")) > 0
        AND "sourceLine" IS NOT NULL
        AND "verificationStatus" = 'ADMIN_VERIFIED'
        AND "verificationMethod" IS NOT NULL
        AND length(btrim("verificationMethod")) > 0
        AND "verificationReference" IS NOT NULL
        AND length(btrim("verificationReference")) > 0
        AND "selectedValue" IS DISTINCT FROM "currentValue"
        AND (
            "expiresAt" IS NULL
            OR "approvedAt" <= "expiresAt"
        )
    )
);

ALTER TABLE "SupplierProfileAmendmentEvent"
ADD CONSTRAINT "SupplierAmendmentEvent_type_check"
CHECK ("eventType" IN ('PROPOSED', 'APPLIED', 'REJECTED'));

CREATE FUNCTION "check_supplier_amendment_source"()
RETURNS trigger AS $$
BEGIN
    IF NEW."sourceType" = 'SUPPLIER_CONTRACT' THEN
        PERFORM 1
        FROM "SupplierContract"
        WHERE "id" = NEW."sourceContractId"
          AND "supplierId" = NEW."supplierId"
        FOR SHARE;
    ELSIF NEW."sourceType" = 'FINANCE_DOCUMENT' THEN
        PERFORM 1
        FROM "FinanceDocument"
        WHERE "id" = NEW."sourceFinanceDocumentId"
          AND "supplierId" = NEW."supplierId"
        FOR SHARE;
    ELSE
        RAISE EXCEPTION 'Unsupported amendment evidence source'
            USING ERRCODE = '23514';
    END IF;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Amendment evidence does not belong to supplier'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SupplierAmendmentProposal_source_guard"
BEFORE INSERT OR UPDATE
ON "SupplierProfileAmendmentProposal"
FOR EACH ROW
EXECUTE FUNCTION "check_supplier_amendment_source"();

CREATE TRIGGER "SupplierAmendmentEvent_source_guard"
BEFORE INSERT
ON "SupplierProfileAmendmentEvent"
FOR EACH ROW
EXECUTE FUNCTION "check_supplier_amendment_source"();

CREATE FUNCTION "check_supplier_amendment_event_proposal"()
RETURNS trigger AS $$
BEGIN
    PERFORM 1
    FROM "SupplierProfileAmendmentProposal" p
    WHERE p."id" = NEW."proposalId"
      AND p."supplierId" = NEW."supplierId"
      AND p."fieldName" = NEW."fieldName"
      AND p."sourceType" = NEW."sourceType"
      AND p."sourceContractId"
          IS NOT DISTINCT FROM NEW."sourceContractId"
      AND p."sourceFinanceDocumentId"
          IS NOT DISTINCT FROM NEW."sourceFinanceDocumentId"
      AND p."sourceFingerprint" = NEW."sourceFingerprint"
      AND (
          (
              NEW."eventType" = 'PROPOSED'
              AND p."status" = 'PENDING'
              AND p."preparedById" = NEW."actorId"
              AND NEW."previousStatus" IS NULL
              AND NEW."newStatus" = 'PENDING'
          )
          OR
          (
              NEW."eventType" = 'APPLIED'
              AND p."status" = 'APPLIED'
              AND p."approvedById" = NEW."actorId"
              AND NEW."previousStatus" = 'PENDING'
              AND NEW."newStatus" = 'APPLIED'
              AND p."currentValue"
                  IS NOT DISTINCT FROM NEW."previousValue"
              AND p."selectedValue"
                  IS NOT DISTINCT FROM NEW."newValue"
              AND p."verificationReference"
                  IS NOT DISTINCT FROM NEW."verificationReference"
              AND p."verificationMethod"
                  IS NOT DISTINCT FROM NEW."verificationMethod"
              AND p."verificationStatus"
                  IS NOT DISTINCT FROM NEW."verificationStatus"
              AND p."sourceLine"
                  IS NOT DISTINCT FROM NEW."sourceLine"
          )
          OR
          (
              NEW."eventType" = 'REJECTED'
              AND p."status" = 'REJECTED'
              AND NEW."previousStatus" = 'PENDING'
              AND NEW."newStatus" = 'REJECTED'
          )
      )
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Amendment event does not match proposal'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SupplierAmendmentEvent_proposal_guard"
BEFORE INSERT ON "SupplierProfileAmendmentEvent"
FOR EACH ROW
EXECUTE FUNCTION "check_supplier_amendment_event_proposal"();

CREATE FUNCTION "protect_supplier_amendment_proposal"()
RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW."status" <> 'PENDING' THEN
            RAISE EXCEPTION 'New proposals must be pending';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD."status" <> 'PENDING'
       OR NEW."status" NOT IN ('APPLIED', 'REJECTED') THEN
        RAISE EXCEPTION 'Invalid amendment status transition';
    END IF;

    IF NEW."id" IS DISTINCT FROM OLD."id"
       OR NEW."supplierId" IS DISTINCT FROM OLD."supplierId"
       OR NEW."fieldName" IS DISTINCT FROM OLD."fieldName"
       OR NEW."currentValue" IS DISTINCT FROM OLD."currentValue"
       OR NEW."candidateValues" IS DISTINCT FROM OLD."candidateValues"
       OR NEW."sourceType" IS DISTINCT FROM OLD."sourceType"
       OR NEW."sourceContractId" IS DISTINCT FROM OLD."sourceContractId"
       OR NEW."sourceFinanceDocumentId" IS DISTINCT FROM OLD."sourceFinanceDocumentId"
       OR NEW."sourceFingerprint" IS DISTINCT FROM OLD."sourceFingerprint"
       OR NEW."sourceUrl" IS DISTINCT FROM OLD."sourceUrl"
       OR NEW."sourceReference" IS DISTINCT FROM OLD."sourceReference"
       OR NEW."preparedById" IS DISTINCT FROM OLD."preparedById"
       OR NEW."expectedSupplierUpdatedAt" IS DISTINCT FROM OLD."expectedSupplierUpdatedAt"
       OR NEW."expiresAt" IS DISTINCT FROM OLD."expiresAt"
       OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
        RAISE EXCEPTION 'Original amendment proposal evidence cannot change';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SupplierAmendmentProposal_lifecycle_guard"
BEFORE INSERT OR UPDATE ON "SupplierProfileAmendmentProposal"
FOR EACH ROW
EXECUTE FUNCTION "protect_supplier_amendment_proposal"();

CREATE UNIQUE INDEX "SupplierAmendmentEvent_one_event_type"
ON "SupplierProfileAmendmentEvent"("proposalId", "eventType");

COMMIT;
