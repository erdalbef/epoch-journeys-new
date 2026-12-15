BEGIN;

SET LOCAL lock_timeout = '5s';

-- AlterTable
ALTER TABLE "Supplier" ADD COLUMN     "hotelGroupId" TEXT;

-- CreateTable
CREATE TABLE "HotelGroup" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "website" TEXT,
    "salesContactName" TEXT,
    "salesEmail" TEXT,
    "salesPhone" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HotelGroup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HotelGroup_nameKey_key" ON "HotelGroup"("nameKey");

-- CreateIndex
CREATE INDEX "HotelGroup_name_idx" ON "HotelGroup"("name");

-- CreateIndex
CREATE INDEX "Supplier_hotelGroupId_idx" ON "Supplier"("hotelGroupId");

-- AddForeignKey
ALTER TABLE "Supplier" ADD CONSTRAINT "Supplier_hotelGroupId_fkey" FOREIGN KEY ("hotelGroupId") REFERENCES "HotelGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Create immutable Hotel Group and supplier affiliation audit history.
CREATE TABLE "HotelGroupAuditEvent" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "targetName" TEXT NOT NULL,
    "previousValues" JSONB,
    "newValues" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "HotelGroupAuditEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "HotelGroupAuditEvent_actorId_createdAt_idx"
ON "HotelGroupAuditEvent"("actorId", "createdAt");

CREATE INDEX "HotelGroupAuditEvent_targetType_targetId_createdAt_idx"
ON "HotelGroupAuditEvent"("targetType", "targetId", "createdAt");

CREATE INDEX "HotelGroupAuditEvent_eventType_createdAt_idx"
ON "HotelGroupAuditEvent"("eventType", "createdAt");

ALTER TABLE "HotelGroupAuditEvent"
ADD CONSTRAINT "HotelGroupAuditEvent_actorId_fkey"
FOREIGN KEY ("actorId") REFERENCES "User"("id")
ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Prevent ordinary updates and deletions of historical audit events.
CREATE FUNCTION "prevent_hotel_group_audit_event_mutation"()
RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'Hotel Group audit events are immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "HotelGroupAuditEvent_immutable"
BEFORE UPDATE OR DELETE ON "HotelGroupAuditEvent"
FOR EACH ROW
EXECUTE FUNCTION "prevent_hotel_group_audit_event_mutation"();

-- Restrict Hotel Group affiliations to HOTEL suppliers.
ALTER TABLE "Supplier"
ADD CONSTRAINT "Supplier_hotelGroup_type_check"
CHECK (
    "hotelGroupId" IS NULL
    OR ("type" IS NOT NULL AND "type" = 'HOTEL')
);

-- Protect affiliated hotels from direct deletion.
CREATE FUNCTION "prevent_affiliated_hotel_deletion"()
RETURNS trigger AS $$
BEGIN
    IF OLD."hotelGroupId" IS NOT NULL THEN
        RAISE EXCEPTION
            'Remove the Hotel Group affiliation before deleting this supplier'
            USING ERRCODE = '23514';
    END IF;

    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Supplier_hotelGroup_delete_guard"
BEFORE DELETE ON "Supplier"
FOR EACH ROW
EXECUTE FUNCTION "prevent_affiliated_hotel_deletion"();

-- Prevent truncation of Hotel Group audit history.
CREATE TRIGGER "HotelGroupAuditEvent_no_truncate"
BEFORE TRUNCATE ON "HotelGroupAuditEvent"
FOR EACH STATEMENT
EXECUTE FUNCTION "prevent_hotel_group_audit_event_mutation"();

COMMIT;
