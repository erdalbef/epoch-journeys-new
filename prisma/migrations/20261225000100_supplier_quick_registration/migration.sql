BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = public;
-- CreateTable
CREATE TABLE "SupplierCategory" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "nameKey" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupplierRegistration" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "categoryId" TEXT,
    "actorId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "purpose" TEXT,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupplierRegistration_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SupplierCategory_nameKey_key" ON "SupplierCategory"("nameKey");

-- CreateIndex
CREATE INDEX "SupplierCategory_createdById_createdAt_idx" ON "SupplierCategory"("createdById", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SupplierRegistration_supplierId_key" ON "SupplierRegistration"("supplierId");

-- CreateIndex
CREATE INDEX "SupplierRegistration_categoryId_idx" ON "SupplierRegistration"("categoryId");

-- CreateIndex
CREATE INDEX "SupplierRegistration_actorId_createdAt_idx" ON "SupplierRegistration"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "SupplierRegistration_purpose_idx" ON "SupplierRegistration"("purpose");

-- AddForeignKey
ALTER TABLE "SupplierCategory" ADD CONSTRAINT "SupplierCategory_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierRegistration" ADD CONSTRAINT "SupplierRegistration_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierRegistration" ADD CONSTRAINT "SupplierRegistration_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "SupplierCategory"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SupplierRegistration" ADD CONSTRAINT "SupplierRegistration_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

COMMIT;
