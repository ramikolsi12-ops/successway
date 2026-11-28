-- Record an unpaid opening balance without inventing historical teaching sessions.
-- All existing charges remain SESSION charges, with their amounts and links unchanged.
BEGIN;
SELECT pg_advisory_xact_lock(736204);

CREATE TYPE "ChargeKind" AS ENUM ('SESSION', 'OPENING_BALANCE');
ALTER TABLE "SessionCharge"
  ADD COLUMN "kind" "ChargeKind" NOT NULL DEFAULT 'SESSION',
  ADD COLUMN "openingDate" DATE,
  ADD COLUMN "openingReason" TEXT,
  ALTER COLUMN "sessionId" DROP NOT NULL;

ALTER TABLE "SessionCharge" ADD CONSTRAINT "SessionCharge_kind_shape" CHECK (
  (kind='SESSION' AND "sessionId" IS NOT NULL AND "openingDate" IS NULL AND "openingReason" IS NULL)
  OR (kind='OPENING_BALANCE' AND "sessionId" IS NULL AND "rateAgreementId" IS NULL
      AND "openingDate" IS NOT NULL AND length(btrim(COALESCE("openingReason",'')))>0
      AND amount>0 AND "voidedAt" IS NULL AND "voidReason" IS NULL)
);
CREATE UNIQUE INDEX "SessionCharge_one_opening_balance_per_professor_key"
  ON "SessionCharge"("teacherId") WHERE kind='OPENING_BALANCE';

CREATE OR REPLACE FUNCTION preserve_session_charge_values() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE correction "AuditLog";
BEGIN
  IF (NEW.kind,NEW."sessionId",NEW."teacherId",NEW."rateAgreementId",NEW."chargedAt",NEW."idempotencyKey",NEW."createdAt",NEW."openingDate",NEW."openingReason")
    IS DISTINCT FROM (OLD.kind,OLD."sessionId",OLD."teacherId",OLD."rateAgreementId",OLD."chargedAt",OLD."idempotencyKey",OLD."createdAt",OLD."openingDate",OLD."openingReason") THEN
    RAISE EXCEPTION 'Les références et les informations d’origine d’une charge sont immuables.' USING ERRCODE='23514';
  END IF;
  IF OLD.kind='OPENING_BALANCE' THEN
    IF (NEW.amount,NEW."pricingSource",NEW."voidedAt",NEW."voidReason")
      IS DISTINCT FROM (OLD.amount,OLD."pricingSource",OLD."voidedAt",OLD."voidReason") THEN
      RAISE EXCEPTION 'Un solde initial ne peut être modifié ni annulé après son enregistrement.' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  -- Preserve the existing audited correction path for completed-session charges.
  IF (NEW.amount,NEW."pricingSource") IS DISTINCT FROM (OLD.amount,OLD."pricingSource") THEN
    SELECT * INTO correction FROM "AuditLog" WHERE id=NULLIF(current_setting('app.financial_audit',true),'')::uuid
      AND action='CORRECTION_TARIF_SEANCE' AND "entityType"='SessionCharge' AND "entityId"=OLD.id::text
      AND length(btrim(COALESCE(reason,'')))>0 AND (before->>'amount')::numeric=OLD.amount AND (after->>'amount')::numeric=NEW.amount;
    IF correction.id IS NULL OR NEW."pricingSource"<>'EXCEPTIONNEL' THEN
      RAISE EXCEPTION 'La correction d’une charge exige un audit correspondant.' USING ERRCODE='23514';
    END IF;
  END IF;
  IF (NEW."voidedAt",NEW."voidReason") IS DISTINCT FROM (OLD."voidedAt",OLD."voidReason") THEN
    RAISE EXCEPTION 'L’annulation directe d’une charge est interdite.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_charge_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(736204);
  IF NEW.kind='OPENING_BALANCE' THEN
    IF TG_OP='INSERT' THEN
      IF NEW."openingDate">(CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Tunis')::date THEN
        RAISE EXCEPTION 'La date de reprise du solde initial ne peut pas être future.' USING ERRCODE='23514';
      END IF;
      IF EXISTS (SELECT 1 FROM "ProfessorPayment" WHERE "teacherId"=NEW."teacherId") THEN
        RAISE EXCEPTION 'Le solde initial doit être enregistré avant tout paiement de ce professeur, y compris un paiement annulé.' USING ERRCODE='23514';
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM "AuditLog" audit
        WHERE audit.id=NULLIF(current_setting('app.financial_audit',true),'')::uuid
          AND audit.action='ENREGISTREMENT_SOLDE_INITIAL' AND audit."entityType"='SessionCharge'
          AND audit."entityId"=NEW.id::text AND audit."adminId" IS NOT NULL
          AND length(btrim(COALESCE(audit.reason,'')))>0 AND audit.reason=NEW."openingReason"
          AND audit.after->>'teacherId'=NEW."teacherId"::text
          AND (audit.after->>'amount')::numeric=NEW.amount
          AND audit.after->>'openingDate'=NEW."openingDate"::text
      ) THEN
        RAISE EXCEPTION 'Le solde initial exige un motif et un audit correspondant au professeur, au montant et à la date de reprise.' USING ERRCODE='23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM "TeachingSession" WHERE id=NEW."sessionId" AND status='TERMINEE'
    AND "teacherId"=NEW."teacherId" AND "rateSnapshot"=NEW.amount) THEN
    RAISE EXCEPTION 'La charge doit correspondre au tarif historique d’une séance terminée du même professeur.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE payment "ProfessorPayment"; charge "SessionCharge"; payment_used numeric; charge_used numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(736204);
  IF TG_OP='UPDATE' THEN
    IF (NEW."paymentId",NEW."chargeId",NEW.amount,NEW."idempotencyKey",NEW."createdAt") IS DISTINCT FROM (OLD."paymentId",OLD."chargeId",OLD.amount,OLD."idempotencyKey",OLD."createdAt") THEN
      RAISE EXCEPTION 'Une affectation historique ne peut pas être réécrite.' USING ERRCODE='23514';
    END IF;
    IF (NEW."voidedAt",NEW."voidReason") IS DISTINCT FROM (OLD."voidedAt",OLD."voidReason") THEN
      IF OLD."voidedAt" IS NOT NULL OR NEW."voidedAt" IS NULL OR NOT EXISTS (
        SELECT 1 FROM "AuditLog" audit JOIN "ProfessorPayment" p ON p."teacherId"::text=audit."entityId"
        WHERE audit.id=NULLIF(current_setting('app.financial_audit',true),'')::uuid AND audit.action='REALLOCATION_FIFO'
        AND audit."entityType"='Teacher' AND p.id=OLD."paymentId" AND length(btrim(COALESCE(audit.reason,'')))>0
      ) THEN RAISE EXCEPTION 'La réaffectation doit être auditée sans supprimer l’historique.' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;
  IF NEW."voidedAt" IS NOT NULL THEN RETURN NEW; END IF;
  SELECT * INTO payment FROM "ProfessorPayment" WHERE id=NEW."paymentId" FOR UPDATE;
  SELECT * INTO charge FROM "SessionCharge" WHERE id=NEW."chargeId" FOR UPDATE;
  IF payment.id IS NULL OR charge.id IS NULL OR payment."voidedAt" IS NOT NULL OR charge."voidedAt" IS NOT NULL
    OR payment."teacherId"<>charge."teacherId"
    OR (charge.kind='SESSION' AND NOT EXISTS (SELECT 1 FROM "TeachingSession" WHERE id=charge."sessionId" AND status='TERMINEE')) THEN
    RAISE EXCEPTION 'L’affectation exige un paiement valide et une charge du même professeur.' USING ERRCODE='23514';
  END IF;
  IF charge.kind='OPENING_BALANCE' AND payment."paymentDate"<charge."openingDate" THEN
    RAISE EXCEPTION 'Le paiement ne peut pas précéder la date de reprise du solde initial auquel il est affecté.' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(sum(amount),0) INTO payment_used FROM "PaymentAllocation" WHERE "paymentId"=NEW."paymentId" AND "voidedAt" IS NULL AND id<>NEW.id;
  SELECT COALESCE(sum(amount),0) INTO charge_used FROM "PaymentAllocation" WHERE "chargeId"=NEW."chargeId" AND "voidedAt" IS NULL AND id<>NEW.id;
  IF NEW.amount<=0 OR payment_used+NEW.amount>payment.amount OR charge_used+NEW.amount>charge.amount THEN
    RAISE EXCEPTION 'L’affectation dépasse le paiement ou le montant restant de la charge.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION validate_professor_settlement_totals() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE professor_id uuid; total_due numeric; total_received numeric;
BEGIN
  IF TG_TABLE_NAME='PaymentAllocation' THEN
    SELECT "teacherId" INTO professor_id FROM "ProfessorPayment" WHERE id=NEW."paymentId";
  ELSE professor_id=NEW."teacherId"; END IF;
  SELECT COALESCE(sum(ch.amount),0) INTO total_due FROM "SessionCharge" ch
    LEFT JOIN "TeachingSession" s ON s.id=ch."sessionId"
    WHERE ch."teacherId"=professor_id AND ch."voidedAt" IS NULL
      AND (ch.kind='OPENING_BALANCE' OR (ch.kind='SESSION' AND s.status='TERMINEE'));
  SELECT COALESCE(sum(amount),0) INTO total_received FROM "ProfessorPayment"
    WHERE "teacherId"=professor_id AND "voidedAt" IS NULL;
  IF total_received>total_due THEN
    RAISE EXCEPTION 'Les paiements ne peuvent pas dépasser les charges existantes, solde initial compris.' USING ERRCODE='23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "ProfessorPayment" p WHERE p."teacherId"=professor_id AND p."voidedAt" IS NULL
    AND p.amount<>(SELECT COALESCE(sum(a.amount),0) FROM "PaymentAllocation" a
      JOIN "SessionCharge" ch ON ch.id=a."chargeId" LEFT JOIN "TeachingSession" s ON s.id=ch."sessionId"
      WHERE a."paymentId"=p.id AND a."voidedAt" IS NULL AND ch."voidedAt" IS NULL
        AND ch."teacherId"=professor_id
        AND ((ch.kind='SESSION' AND s.status='TERMINEE')
          OR (ch.kind='OPENING_BALANCE' AND p."paymentDate">=ch."openingDate")))
  ) THEN RAISE EXCEPTION 'Chaque paiement valide doit être entièrement affecté aux charges existantes du professeur.' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END;
$$;

INSERT INTO "AuditLog" (id,action,"entityType","entityId",reason)
VALUES (gen_random_uuid(),'EVOLUTION_SOLDE_INITIAL','Application','opening-balances','Solde initial impayé unique et audité par professeur, sans création de séance historique ni modification des écritures existantes.');
COMMIT;
