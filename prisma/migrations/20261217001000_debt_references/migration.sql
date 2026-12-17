-- Additive only: no existing row, column, amount, account or reference is rewritten.
BEGIN;

CREATE TABLE "FinanceDebtReference" (
  "id" UUID NOT NULL,
  "sequence" SERIAL NOT NULL,
  "initialAmount" DECIMAL(14,3) NOT NULL,
  "referenceAt" TIMESTAMPTZ(3) NOT NULL,
  "snapshot" JSONB NOT NULL,
  "reason" VARCHAR(1000) NOT NULL,
  "notes" VARCHAR(2000),
  "adminId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FinanceDebtReference_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FinanceDebtReference_amount" CHECK ("initialAmount" >= 0),
  CONSTRAINT "FinanceDebtReference_reason" CHECK (length(trim("reason")) > 0),
  CONSTRAINT "FinanceDebtReference_snapshot" CHECK ("snapshot"->>'version' = '1' AND jsonb_typeof("snapshot"->'excludedRoots') = 'array'),
  CONSTRAINT "FinanceDebtReference_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "FinanceDebtReference_sequence_key" ON "FinanceDebtReference"("sequence");
CREATE INDEX "FinanceDebtReference_referenceAt_sequence_idx" ON "FinanceDebtReference"("referenceAt", "sequence");

CREATE TABLE "FinanceDebtCorrection" (
  "id" UUID NOT NULL,
  "sequence" SERIAL NOT NULL,
  "referenceId" UUID,
  "legacyConfigurationId" UUID,
  "initialAmount" DECIMAL(14,3) NOT NULL,
  "reason" VARCHAR(1000) NOT NULL,
  "notes" VARCHAR(2000),
  "adminId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FinanceDebtCorrection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FinanceDebtCorrection_amount" CHECK ("initialAmount" >= 0),
  CONSTRAINT "FinanceDebtCorrection_target" CHECK (("referenceId" IS NULL) <> ("legacyConfigurationId" IS NULL)),
  CONSTRAINT "FinanceDebtCorrection_reason" CHECK (length(trim("reason")) > 0),
  CONSTRAINT "FinanceDebtCorrection_referenceId_fkey" FOREIGN KEY ("referenceId") REFERENCES "FinanceDebtReference"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FinanceDebtCorrection_legacyConfigurationId_fkey" FOREIGN KEY ("legacyConfigurationId") REFERENCES "FinanceDebtConfiguration"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FinanceDebtCorrection_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "FinanceDebtCorrection_sequence_key" ON "FinanceDebtCorrection"("sequence");
CREATE INDEX "FinanceDebtCorrection_referenceId_sequence_idx" ON "FinanceDebtCorrection"("referenceId", "sequence");
CREATE INDEX "FinanceDebtCorrection_legacyConfigurationId_sequence_idx" ON "FinanceDebtCorrection"("legacyConfigurationId", "sequence");

CREATE TABLE "FinanceDebtDecision" (
  "id" UUID NOT NULL,
  "sequence" SERIAL NOT NULL,
  "referenceId" UUID NOT NULL,
  "family" VARCHAR(10) NOT NULL,
  "rootId" UUID NOT NULL,
  "included" BOOLEAN NOT NULL,
  "reason" VARCHAR(1000) NOT NULL,
  "adminId" UUID NOT NULL,
  "decidedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "FinanceDebtDecision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FinanceDebtDecision_family" CHECK ("family" IN ('RECEIPT','BUVETTE','ENTRY')),
  CONSTRAINT "FinanceDebtDecision_reason" CHECK (length(trim("reason")) > 0),
  CONSTRAINT "FinanceDebtDecision_referenceId_fkey" FOREIGN KEY ("referenceId") REFERENCES "FinanceDebtReference"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FinanceDebtDecision_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "FinanceDebtDecision_sequence_key" ON "FinanceDebtDecision"("sequence");
CREATE INDEX "FinanceDebtDecision_referenceId_family_rootId_sequence_idx" ON "FinanceDebtDecision"("referenceId", "family", "rootId", "sequence");

CREATE TRIGGER "FinanceDebtReference_immutable" BEFORE UPDATE OR DELETE ON "FinanceDebtReference" FOR EACH ROW EXECUTE FUNCTION private_finance_immutable();
CREATE TRIGGER "FinanceDebtCorrection_immutable" BEFORE UPDATE OR DELETE ON "FinanceDebtCorrection" FOR EACH ROW EXECUTE FUNCTION private_finance_immutable();
CREATE TRIGGER "FinanceDebtDecision_immutable" BEFORE UPDATE OR DELETE ON "FinanceDebtDecision" FOR EACH ROW EXECUTE FUNCTION private_finance_immutable();
COMMIT;
