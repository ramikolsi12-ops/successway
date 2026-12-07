BEGIN;
SELECT pg_advisory_xact_lock(736205);

-- CreateEnum
CREATE TYPE "BuvetteProductKind" AS ENUM ('RETAIL', 'CONSUMABLE');

-- CreateEnum
CREATE TYPE "BuvetteOperationKind" AS ENUM ('INITIAL_STOCK', 'PURCHASE', 'SALE', 'COPY', 'CONSUMPTION', 'LOSS', 'OPENING_CASH', 'CASH_IN', 'CASH_OUT', 'EXPENSE');

-- CreateEnum
CREATE TYPE "BuvetteCopyKind" AS ENUM ('BLACK_WHITE', 'COLOR');

-- CreateTable
CREATE TABLE "BuvetteCategory" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "nameKey" VARCHAR(150) NOT NULL,

    CONSTRAINT "BuvetteCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuvetteProduct" (
    "id" UUID NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "nameKey" VARCHAR(200) NOT NULL,
    "categoryId" UUID NOT NULL,
    "kind" "BuvetteProductKind" NOT NULL,
    "description" TEXT,
    "unit" VARCHAR(40) NOT NULL DEFAULT 'pièce',
    "salePrice" DECIMAL(14,3),
    "lowStockThreshold" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BuvetteProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuvetteCopyRate" (
    "kind" "BuvetteCopyKind" NOT NULL,
    "price" DECIMAL(14,3) NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BuvetteCopyRate_pkey" PRIMARY KEY ("kind")
);

-- CreateTable
CREATE TABLE "BuvetteCommand" (
    "id" UUID NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "action" VARCHAR(60) NOT NULL,
    "result" JSONB NOT NULL,
    "adminId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BuvetteCommand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuvetteOperation" (
    "id" UUID NOT NULL,
    "kind" "BuvetteOperationKind" NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "supplier" VARCHAR(200),
    "reason" TEXT,
    "notes" TEXT,
    "amount" DECIMAL(14,3) NOT NULL,
    "cashAmount" DECIMAL(14,3) NOT NULL,
    "recordedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMPTZ(3),
    "voidReason" TEXT,
    "voidedById" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BuvetteOperation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuvetteOperationLine" (
    "id" UUID NOT NULL,
    "operationId" UUID NOT NULL,
    "productId" UUID,
    "productName" VARCHAR(150) NOT NULL,
    "productKind" "BuvetteProductKind",
    "copyKind" "BuvetteCopyKind",
    "quantity" DECIMAL(14,3) NOT NULL,
    "unitPrice" DECIMAL(23,9) NOT NULL,
    "amount" DECIMAL(14,3) NOT NULL,
    "newSalePrice" DECIMAL(14,3),

    CONSTRAINT "BuvetteOperationLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuvetteStockLot" (
    "id" UUID NOT NULL,
    "lineId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "acquiredAt" TIMESTAMPTZ(3) NOT NULL,
    "initialQuantity" DECIMAL(14,3) NOT NULL,
    "initialCost" DECIMAL(14,3) NOT NULL,
    "remainingQuantity" DECIMAL(14,3) NOT NULL,
    "remainingCost" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "BuvetteStockLot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuvetteOperationRevision" (
    "id" UUID NOT NULL,
    "operationId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BuvetteOperationRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuvetteStockMovement" (
    "id" UUID NOT NULL,
    "revisionId" UUID NOT NULL,
    "lineId" UUID NOT NULL,
    "lotId" UUID NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "cost" DECIMAL(14,3) NOT NULL,

    CONSTRAINT "BuvetteStockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuvetteCorrection" (
    "id" UUID NOT NULL,
    "originalId" UUID NOT NULL,
    "replacementId" UUID,
    "reason" TEXT NOT NULL,
    "adminId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BuvetteCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BuvetteCashMovement" (
    "id" UUID NOT NULL,
    "sequence" SERIAL NOT NULL,
    "operationId" UUID,
    "correctionId" UUID,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "amount" DECIMAL(14,3) NOT NULL,
    "description" TEXT NOT NULL,
    "adminId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BuvetteCashMovement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BuvetteCategory_nameKey_key" ON "BuvetteCategory"("nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "BuvetteProduct_nameKey_key" ON "BuvetteProduct"("nameKey");

-- CreateIndex
CREATE INDEX "BuvetteProduct_kind_active_idx" ON "BuvetteProduct"("kind", "active");

-- CreateIndex
CREATE INDEX "BuvetteOperation_occurredAt_id_idx" ON "BuvetteOperation"("occurredAt", "id");

-- CreateIndex
CREATE INDEX "BuvetteOperation_kind_occurredAt_idx" ON "BuvetteOperation"("kind", "occurredAt");

-- CreateIndex
CREATE INDEX "BuvetteOperation_recordedById_occurredAt_idx" ON "BuvetteOperation"("recordedById", "occurredAt");

-- CreateIndex
CREATE INDEX "BuvetteOperationLine_operationId_idx" ON "BuvetteOperationLine"("operationId");

-- CreateIndex
CREATE INDEX "BuvetteOperationLine_productId_idx" ON "BuvetteOperationLine"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "BuvetteStockLot_lineId_key" ON "BuvetteStockLot"("lineId");

-- CreateIndex
CREATE INDEX "BuvetteStockLot_productId_acquiredAt_id_idx" ON "BuvetteStockLot"("productId", "acquiredAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "BuvetteOperationRevision_operationId_version_key" ON "BuvetteOperationRevision"("operationId", "version");

-- CreateIndex
CREATE INDEX "BuvetteStockMovement_revisionId_idx" ON "BuvetteStockMovement"("revisionId");

-- CreateIndex
CREATE INDEX "BuvetteStockMovement_lotId_idx" ON "BuvetteStockMovement"("lotId");

-- CreateIndex
CREATE UNIQUE INDEX "BuvetteCorrection_originalId_key" ON "BuvetteCorrection"("originalId");

-- CreateIndex
CREATE UNIQUE INDEX "BuvetteCorrection_replacementId_key" ON "BuvetteCorrection"("replacementId");

-- CreateIndex
CREATE UNIQUE INDEX "BuvetteCashMovement_sequence_key" ON "BuvetteCashMovement"("sequence");

-- CreateIndex
CREATE UNIQUE INDEX "BuvetteCashMovement_operationId_key" ON "BuvetteCashMovement"("operationId");

-- CreateIndex
CREATE UNIQUE INDEX "BuvetteCashMovement_correctionId_key" ON "BuvetteCashMovement"("correctionId");

-- CreateIndex
CREATE INDEX "BuvetteCashMovement_occurredAt_sequence_idx" ON "BuvetteCashMovement"("occurredAt", "sequence");

-- AddForeignKey
ALTER TABLE "BuvetteProduct" ADD CONSTRAINT "BuvetteProduct_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "BuvetteCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteCommand" ADD CONSTRAINT "BuvetteCommand_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteOperation" ADD CONSTRAINT "BuvetteOperation_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteOperation" ADD CONSTRAINT "BuvetteOperation_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteOperationLine" ADD CONSTRAINT "BuvetteOperationLine_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "BuvetteOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteOperationLine" ADD CONSTRAINT "BuvetteOperationLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "BuvetteProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteStockLot" ADD CONSTRAINT "BuvetteStockLot_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "BuvetteOperationLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteStockLot" ADD CONSTRAINT "BuvetteStockLot_productId_fkey" FOREIGN KEY ("productId") REFERENCES "BuvetteProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteOperationRevision" ADD CONSTRAINT "BuvetteOperationRevision_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "BuvetteOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteStockMovement" ADD CONSTRAINT "BuvetteStockMovement_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "BuvetteOperationRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteStockMovement" ADD CONSTRAINT "BuvetteStockMovement_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "BuvetteOperationLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteStockMovement" ADD CONSTRAINT "BuvetteStockMovement_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "BuvetteStockLot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteCorrection" ADD CONSTRAINT "BuvetteCorrection_originalId_fkey" FOREIGN KEY ("originalId") REFERENCES "BuvetteOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteCorrection" ADD CONSTRAINT "BuvetteCorrection_replacementId_fkey" FOREIGN KEY ("replacementId") REFERENCES "BuvetteOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteCorrection" ADD CONSTRAINT "BuvetteCorrection_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteCashMovement" ADD CONSTRAINT "BuvetteCashMovement_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "BuvetteOperation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteCashMovement" ADD CONSTRAINT "BuvetteCashMovement_correctionId_fkey" FOREIGN KEY ("correctionId") REFERENCES "BuvetteCorrection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BuvetteCashMovement" ADD CONSTRAINT "BuvetteCashMovement_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Buvette_one_opening_cash" ON "BuvetteOperation" (kind) WHERE kind='OPENING_CASH' AND "voidedAt" IS NULL;
ALTER TABLE "BuvetteProduct" ADD CONSTRAINT "BuvetteProduct_values" CHECK ("lowStockThreshold">=0 AND ((kind='RETAIL' AND "salePrice" IS NOT NULL AND "salePrice">0) OR (kind='CONSUMABLE' AND "salePrice" IS NULL)));
ALTER TABLE "BuvetteCopyRate" ADD CONSTRAINT "BuvetteCopyRate_positive" CHECK (price>0);
ALTER TABLE "BuvetteOperation" ADD CONSTRAINT "BuvetteOperation_values" CHECK (amount>=0 AND version>=0 AND (("voidedAt" IS NULL AND "voidReason" IS NULL AND "voidedById" IS NULL) OR ("voidedAt" IS NOT NULL AND "voidReason" IS NOT NULL AND length(btrim("voidReason"))>=3 AND "voidedById" IS NOT NULL)));
ALTER TABLE "BuvetteOperationLine" ADD CONSTRAINT "BuvetteLine_values" CHECK (quantity>0 AND amount>=0 AND "unitPrice">=0 AND (("productId" IS NOT NULL AND "productKind" IS NOT NULL AND "copyKind" IS NULL) OR ("productId" IS NULL AND "productKind" IS NULL AND "copyKind" IS NOT NULL)));
ALTER TABLE "BuvetteStockLot" ADD CONSTRAINT "BuvetteStockLot_values" CHECK ("initialQuantity">0 AND "initialCost">=0 AND "remainingQuantity">=0 AND "remainingQuantity"<="initialQuantity" AND "remainingCost">=0 AND "remainingCost"<="initialCost" AND ("remainingQuantity">0 OR "remainingCost"=0));
ALTER TABLE "BuvetteStockMovement" ADD CONSTRAINT "BuvetteMovement_values" CHECK (quantity<>0 AND ((quantity>0 AND cost>=0) OR (quantity<0 AND cost<=0)));
ALTER TABLE "BuvetteCashMovement" ADD CONSTRAINT "BuvetteCash_source" CHECK (("operationId" IS NULL)<>("correctionId" IS NULL));

CREATE FUNCTION buvette_immutable_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'L’historique de la buvette est conservé. Utilisez une correction motivée.' USING ERRCODE='23514'; END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['BuvetteOperationLine','BuvetteOperationRevision','BuvetteStockMovement','BuvetteCashMovement','BuvetteCorrection','BuvetteCommand'] LOOP
  EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION buvette_immutable_history()',t||'_immutable',t);
 END LOOP;
END $$;
CREATE FUNCTION buvette_protect_operation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'La suppression d’une opération de buvette est interdite.' USING ERRCODE='23514'; END IF;
 IF (to_jsonb(NEW)-'version'-'voidedAt'-'voidReason'-'voidedById') IS DISTINCT FROM (to_jsonb(OLD)-'version'-'voidedAt'-'voidReason'-'voidedById') OR NEW.version<OLD.version THEN
  RAISE EXCEPTION 'Les valeurs originales de l’opération sont immuables.' USING ERRCODE='23514';
 END IF;
 IF OLD."voidedAt" IS NOT NULL AND (NEW."voidedAt",NEW."voidReason",NEW."voidedById") IS DISTINCT FROM (OLD."voidedAt",OLD."voidReason",OLD."voidedById") THEN
  RAISE EXCEPTION 'Une opération annulée ne peut pas être réactivée.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "BuvetteOperation_protection" BEFORE UPDATE OR DELETE ON "BuvetteOperation" FOR EACH ROW EXECUTE FUNCTION buvette_protect_operation();
CREATE FUNCTION buvette_validate_operation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o "BuvetteOperation"; total numeric; n integer;
BEGIN
 SELECT * INTO o FROM "BuvetteOperation" WHERE id=NEW.id;
 IF o.version<1 OR NOT EXISTS(SELECT 1 FROM "BuvetteOperationRevision" WHERE "operationId"=o.id AND version=o.version) THEN
  RAISE EXCEPTION 'La projection financière de la buvette est manquante.' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(sum(amount),0),count(*) INTO total,n FROM "BuvetteOperationLine" WHERE "operationId"=o.id;
 IF (o.kind IN ('INITIAL_STOCK','PURCHASE','SALE','COPY') AND (n=0 OR total<>o.amount)) OR (o.kind IN ('CONSUMPTION','LOSS') AND (n=0 OR o.amount<>0)) OR (o.kind IN ('OPENING_CASH','CASH_IN','CASH_OUT','EXPENSE') AND n<>0) THEN
  RAISE EXCEPTION 'Le montant de l’opération ne correspond pas à ses lignes.' USING ERRCODE='23514'; END IF;
 IF o."cashAmount"<>(CASE WHEN o.kind IN ('SALE','COPY','OPENING_CASH','CASH_IN') THEN o.amount WHEN o.kind IN ('PURCHASE','CASH_OUT','EXPENSE') THEN -o.amount ELSE 0 END) THEN
  RAISE EXCEPTION 'Le mouvement de caisse ne correspond pas à l’opération.' USING ERRCODE='23514'; END IF;
 IF o.kind IN ('PURCHASE','SALE','COPY','OPENING_CASH','CASH_IN','CASH_OUT','EXPENSE') AND NOT EXISTS(SELECT 1 FROM "BuvetteCashMovement" WHERE "operationId"=o.id AND amount=o."cashAmount" AND "occurredAt"=o."occurredAt" AND "adminId"=o."recordedById") THEN
  RAISE EXCEPTION 'Le mouvement de caisse est manquant.' USING ERRCODE='23514'; END IF;
 IF o."voidedAt" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "BuvetteCorrection" WHERE "originalId"=o.id AND reason=o."voidReason" AND "adminId"=o."voidedById") THEN
  RAISE EXCEPTION 'L’annulation exige une correction historisée.' USING ERRCODE='23514'; END IF;
 IF o."voidedAt" IS NOT NULL AND o.kind IN ('PURCHASE','SALE','COPY','OPENING_CASH','CASH_IN','CASH_OUT','EXPENSE') AND NOT EXISTS(SELECT 1 FROM "BuvetteCorrection" c JOIN "BuvetteCashMovement" m ON m."correctionId"=c.id WHERE c."originalId"=o.id AND m.amount=-o."cashAmount") THEN
  RAISE EXCEPTION 'L’annulation exige une contre-écriture de caisse.' USING ERRCODE='23514'; END IF;
 IF o.kind='INITIAL_STOCK' AND o."voidedAt" IS NULL AND EXISTS(SELECT 1 FROM "BuvetteOperationLine" l JOIN "BuvetteOperationLine" other ON other."productId"=l."productId" JOIN "BuvetteOperation" p ON p.id=other."operationId" WHERE l."operationId"=o.id AND p.kind='INITIAL_STOCK' AND p."voidedAt" IS NULL GROUP BY l."productId" HAVING count(*)>1) THEN
  RAISE EXCEPTION 'Un produit ne peut avoir deux reprises de stock actives.' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM "BuvetteOperationLine" l LEFT JOIN "BuvetteProduct" p ON p.id=l."productId" WHERE l."operationId"=o.id AND ((o.kind='COPY' AND (l."copyKind" IS NULL OR l.quantity<>trunc(l.quantity))) OR (o.kind<>'COPY' AND l."productId" IS NULL) OR (o.kind='SALE' AND l."productKind"<>'RETAIL') OR (o.kind='CONSUMPTION' AND l."productKind"<>'CONSUMABLE') OR (l."productId" IS NOT NULL AND l."productKind"<>p.kind))) THEN
  RAISE EXCEPTION 'Le type de produit ou le nombre de pages est invalide.' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "BuvetteOperation_consistency" AFTER INSERT OR UPDATE ON "BuvetteOperation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION buvette_validate_operation();

CREATE FUNCTION buvette_validate_lot() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE lot "BuvetteStockLot"; identifier uuid; q numeric; c numeric;
BEGIN
 IF TG_TABLE_NAME='BuvetteStockMovement' THEN identifier=NEW."lotId"; ELSE identifier=NEW.id; END IF;
 IF TG_TABLE_NAME='BuvetteStockMovement' THEN
  IF NOT EXISTS(SELECT 1 FROM "BuvetteOperationLine" l JOIN "BuvetteOperationRevision" r ON r."operationId"=l."operationId" JOIN "BuvetteStockLot" s ON s."productId"=l."productId" WHERE l.id=NEW."lineId" AND r.id=NEW."revisionId" AND s.id=NEW."lotId") THEN
   RAISE EXCEPTION 'Le mouvement doit relier la ligne, sa révision et un lot du même produit.' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT * INTO lot FROM "BuvetteStockLot" WHERE id=identifier;
 SELECT COALESCE(sum(m.quantity),0),COALESCE(sum(m.cost),0) INTO q,c FROM "BuvetteStockMovement" m JOIN "BuvetteOperationRevision" r ON r.id=m."revisionId" JOIN "BuvetteOperation" o ON o.id=r."operationId" AND o.version=r.version AND o."voidedAt" IS NULL WHERE m."lotId"=identifier;
 IF q<>lot."remainingQuantity" OR c<>lot."remainingCost" THEN RAISE EXCEPTION 'Le stock doit correspondre aux mouvements FIFO courants.' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "BuvetteLot_consistency" AFTER INSERT OR UPDATE ON "BuvetteStockLot" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION buvette_validate_lot();
CREATE CONSTRAINT TRIGGER "BuvetteMovement_consistency" AFTER INSERT ON "BuvetteStockMovement" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION buvette_validate_lot();
CREATE FUNCTION buvette_protect_lot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'La suppression des lots est interdite.' USING ERRCODE='23514'; END IF;
 IF (to_jsonb(NEW)-'remainingQuantity'-'remainingCost') IS DISTINCT FROM (to_jsonb(OLD)-'remainingQuantity'-'remainingCost') THEN RAISE EXCEPTION 'Les valeurs initiales du lot sont immuables.' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "BuvetteLot_protection" BEFORE UPDATE OR DELETE ON "BuvetteStockLot" FOR EACH ROW EXECUTE FUNCTION buvette_protect_lot();
CREATE FUNCTION buvette_product_kind() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.kind<>OLD.kind AND EXISTS(SELECT 1 FROM "BuvetteOperationLine" WHERE "productId"=OLD.id) THEN RAISE EXCEPTION 'Le type d’un produit utilisé dans l’historique est immuable.' USING ERRCODE='23514'; END IF; RETURN NEW; END $$;
CREATE TRIGGER "BuvetteProduct_kind" BEFORE UPDATE ON "BuvetteProduct" FOR EACH ROW EXECUTE FUNCTION buvette_product_kind();
CREATE FUNCTION buvette_validate_cash() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."operationId" IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM "BuvetteOperation" o WHERE o.id=NEW."operationId" AND o."cashAmount"=NEW.amount AND o."occurredAt"=NEW."occurredAt" AND o."recordedById"=NEW."adminId" AND o.kind IN ('PURCHASE','SALE','COPY','OPENING_CASH','CASH_IN','CASH_OUT','EXPENSE')) THEN RAISE EXCEPTION 'Le mouvement de caisse exige une opération correspondante.' USING ERRCODE='23514'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM "BuvetteCorrection" c JOIN "BuvetteOperation" o ON o.id=c."originalId" WHERE c.id=NEW."correctionId" AND -o."cashAmount"=NEW.amount AND o."occurredAt"=NEW."occurredAt" AND c."adminId"=NEW."adminId") THEN RAISE EXCEPTION 'La contre-écriture exige une correction correspondante.' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "BuvetteCash_consistency" AFTER INSERT ON "BuvetteCashMovement" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION buvette_validate_cash();

INSERT INTO "AuditLog" (id,action,"entityType","entityId",reason) VALUES (gen_random_uuid(),'INSTALLATION_BUVETTE','Application','buvette','Installation additive de la buvette : aucun compte, paiement ou stock existant modifié.');
COMMIT;

