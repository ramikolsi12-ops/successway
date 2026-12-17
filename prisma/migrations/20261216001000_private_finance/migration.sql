BEGIN;
-- Entirely additive: no existing table, account, business row or balance is changed.
-- CreateEnum
CREATE TYPE "FinanceActivity" AS ENUM ('CENTRE', 'HOUSING', 'AGRICULTURE');

-- CreateEnum
CREATE TYPE "FinanceEntryKind" AS ENUM ('INCOME', 'EXPENSE', 'SALARY_PAYMENT', 'CONTRIBUTION', 'DEBT');

-- CreateTable
CREATE TABLE "PrivateFinanceGrant" (
    "adminId" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PrivateFinanceGrant_pkey" PRIMARY KEY ("adminId")
);

-- CreateTable
CREATE TABLE "FinanceContributor" (
    "id" UUID NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "notes" VARCHAR(2000),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FinanceContributor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceEntry" (
    "id" UUID NOT NULL,
    "kind" "FinanceEntryKind" NOT NULL,
    "activity" "FinanceActivity",
    "amount" DECIMAL(14,3) NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "notes" VARCHAR(2000),
    "personName" VARCHAR(150),
    "concernedMonth" DATE,
    "salaryMonth" DATE,
    "contributorId" UUID,
    "acknowledged" BOOLEAN NOT NULL DEFAULT false,
    "recordedById" UUID NOT NULL,
    "replacesId" UUID,
    "voidedAt" TIMESTAMPTZ(3),
    "voidReason" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinanceEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceSalaryRule" (
    "id" UUID NOT NULL,
    "effectiveMonth" DATE NOT NULL,
    "amount" DECIMAL(14,3) NOT NULL,
    "notes" VARCHAR(2000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FinanceSalaryRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceSalaryOverride" (
    "id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "amount" DECIMAL(14,3),
    "notes" VARCHAR(2000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FinanceSalaryOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceDebtConfiguration" (
    "id" UUID NOT NULL,
    "sequence" SERIAL NOT NULL,
    "initialAmount" DECIMAL(14,3) NOT NULL,
    "trackingStartDate" DATE NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinanceDebtConfiguration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceCommand" (
    "id" UUID NOT NULL,
    "action" VARCHAR(80) NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "adminId" UUID NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinanceCommand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceAudit" (
    "id" UUID NOT NULL,
    "adminId" UUID,
    "commandId" UUID,
    "action" VARCHAR(80) NOT NULL,
    "entityType" VARCHAR(80) NOT NULL,
    "entityId" VARCHAR(200) NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FinanceAudit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinanceContributor_active_name_idx" ON "FinanceContributor"("active", "name");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceEntry_replacesId_key" ON "FinanceEntry"("replacesId");

-- CreateIndex
CREATE INDEX "FinanceEntry_effectiveDate_kind_voidedAt_idx" ON "FinanceEntry"("effectiveDate", "kind", "voidedAt");

-- CreateIndex
CREATE INDEX "FinanceEntry_activity_effectiveDate_idx" ON "FinanceEntry"("activity", "effectiveDate");

-- CreateIndex
CREATE INDEX "FinanceEntry_contributorId_effectiveDate_idx" ON "FinanceEntry"("contributorId", "effectiveDate");

-- CreateIndex
CREATE INDEX "FinanceEntry_salaryMonth_voidedAt_idx" ON "FinanceEntry"("salaryMonth", "voidedAt");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceSalaryRule_effectiveMonth_key" ON "FinanceSalaryRule"("effectiveMonth");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceSalaryOverride_month_key" ON "FinanceSalaryOverride"("month");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceDebtConfiguration_sequence_key" ON "FinanceDebtConfiguration"("sequence");

-- CreateIndex
CREATE INDEX "FinanceAudit_entityType_entityId_createdAt_idx" ON "FinanceAudit"("entityType", "entityId", "createdAt");

-- AddForeignKey
ALTER TABLE "PrivateFinanceGrant" ADD CONSTRAINT "PrivateFinanceGrant_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_contributorId_fkey" FOREIGN KEY ("contributorId") REFERENCES "FinanceContributor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "FinanceEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceCommand" ADD CONSTRAINT "FinanceCommand_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceAudit" ADD CONSTRAINT "FinanceAudit_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_positive" CHECK (amount > 0);
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_structure" CHECK (
 (kind IN ('INCOME','EXPENSE') AND activity IS NOT NULL AND "salaryMonth" IS NULL AND "contributorId" IS NULL AND NOT(kind='INCOME' AND activity='CENTRE')) OR
 (kind='SALARY_PAYMENT' AND activity IS NULL AND "salaryMonth" IS NOT NULL AND "contributorId" IS NULL) OR
 (kind='CONTRIBUTION' AND activity IS NULL AND "salaryMonth" IS NULL AND "contributorId" IS NOT NULL AND acknowledged) OR
 (kind='DEBT' AND "salaryMonth" IS NULL AND "contributorId" IS NULL AND acknowledged)
);
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_housing_person" CHECK (kind<>'INCOME' OR activity<>'HOUSING' OR length(trim("personName"))>0 AND "personName" IS NOT NULL);
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_reason" CHECK (length(trim(reason))>0);
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_void_reason" CHECK (("voidedAt" IS NULL AND "voidReason" IS NULL) OR ("voidedAt" IS NOT NULL AND length(trim("voidReason"))>0 AND "voidReason" IS NOT NULL));
ALTER TABLE "FinanceEntry" ADD CONSTRAINT "FinanceEntry_months" CHECK (("salaryMonth" IS NULL OR extract(day FROM "salaryMonth")=1) AND ("concernedMonth" IS NULL OR extract(day FROM "concernedMonth")=1));
ALTER TABLE "FinanceDebtConfiguration" ADD CONSTRAINT "FinanceDebtConfiguration_positive" CHECK ("initialAmount">=0);
ALTER TABLE "FinanceSalaryRule" ADD CONSTRAINT "FinanceSalaryRule_amount_month" CHECK (amount>=0 AND extract(day FROM "effectiveMonth")=1);
ALTER TABLE "FinanceSalaryOverride" ADD CONSTRAINT "FinanceSalaryOverride_amount_month" CHECK ((amount IS NULL OR amount>=0) AND extract(day FROM month)=1);

CREATE FUNCTION private_finance_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Historique financier privé immuable.' USING ERRCODE='23514'; END $$;
CREATE TRIGGER "FinanceAudit_immutable" BEFORE UPDATE OR DELETE ON "FinanceAudit" FOR EACH ROW EXECUTE FUNCTION private_finance_immutable();
CREATE TRIGGER "FinanceCommand_immutable" BEFORE UPDATE OR DELETE ON "FinanceCommand" FOR EACH ROW EXECUTE FUNCTION private_finance_immutable();
CREATE TRIGGER "FinanceDebtConfiguration_immutable" BEFORE UPDATE OR DELETE ON "FinanceDebtConfiguration" FOR EACH ROW EXECUTE FUNCTION private_finance_immutable();
CREATE UNIQUE INDEX "PrivateFinanceGrant_one_active_owner" ON "PrivateFinanceGrant" ((true)) WHERE active;

CREATE FUNCTION private_finance_guard_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE identifier text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Conservez les données financières et leur historique.' USING ERRCODE='23514'; END IF;
 identifier=COALESCE(to_jsonb(OLD)->>'id',to_jsonb(OLD)->>'adminId');
 IF NOT EXISTS (SELECT 1 FROM "FinanceAudit" a WHERE a."entityType"=TG_TABLE_NAME AND a."entityId"=identifier AND a."commandId"::text=current_setting('successway.private_command',true)) THEN
  RAISE EXCEPTION 'Une correction privée exige un audit préalable.' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='FinanceEntry' THEN
  IF OLD."voidedAt" IS NOT NULL OR NEW."voidedAt" IS NULL OR
    (to_jsonb(NEW)-'voidedAt'-'voidReason') IS DISTINCT FROM (to_jsonb(OLD)-'voidedAt'-'voidReason') THEN
   RAISE EXCEPTION 'L’original financier est immuable; créez une écriture de remplacement.' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "FinanceEntry_protection" BEFORE UPDATE OR DELETE ON "FinanceEntry" FOR EACH ROW EXECUTE FUNCTION private_finance_guard_change();
CREATE TRIGGER "FinanceContributor_protection" BEFORE UPDATE OR DELETE ON "FinanceContributor" FOR EACH ROW EXECUTE FUNCTION private_finance_guard_change();
CREATE TRIGGER "FinanceSalaryRule_protection" BEFORE UPDATE OR DELETE ON "FinanceSalaryRule" FOR EACH ROW EXECUTE FUNCTION private_finance_guard_change();
CREATE TRIGGER "FinanceSalaryOverride_protection" BEFORE UPDATE OR DELETE ON "FinanceSalaryOverride" FOR EACH ROW EXECUTE FUNCTION private_finance_guard_change();
CREATE TRIGGER "PrivateFinanceGrant_protection" BEFORE UPDATE OR DELETE ON "PrivateFinanceGrant" FOR EACH ROW EXECUTE FUNCTION private_finance_guard_change();
COMMIT;
