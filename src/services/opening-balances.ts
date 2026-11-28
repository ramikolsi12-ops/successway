import "server-only";
import { randomUUID } from "node:crypto";
import { openingBalanceSchema } from "@/validations/opening-balances";
import { uuidSchema } from "@/validations/management";
import { money } from "@/lib/money";
import { atTunis } from "@/lib/scheduling";
import { BusinessError } from "@/lib/business-error";
import { assertFinancialIntegrity, readFinancialState } from "@/services/financial-state";
import { auditContext, commandAudit, financialTransaction, recordedCommand } from "@/services/payments";
import { missingRecord, type Actor } from "@/services/management-shared";

export async function createOpeningBalance(teacherId: string, input: unknown, actor: Actor) {
  uuidSchema.parse(teacherId);
  const data = openingBalanceSchema.parse(input);
  const amount = money(data.amount).toFixed(3);
  const request = { teacherId, amount, openingDate: data.openingDate, reason: data.reason };
  return financialTransaction(async tx => {
    const replay = await recordedCommand(tx, data.idempotencyKey, "ENREGISTREMENT_SOLDE_INITIAL", request);
    if (replay) return replay;
    if (!await tx.teacher.findUnique({ where: { id: teacherId }, select: { id: true } })) missingRecord("Professeur");
    if (await tx.professorPayment.findFirst({ where: { teacherId }, select: { id: true } })) {
      throw new BusinessError("Le solde initial doit être enregistré avant le premier paiement du professeur. Ses paiements et leur historique sont conservés.", 409);
    }
    if (await tx.sessionCharge.findFirst({ where: { teacherId, kind: "OPENING_BALANCE" }, select: { id: true } })) {
      throw new BusinessError("Ce professeur possède déjà un solde initial. Il ne peut être enregistré qu’une seule fois.", 409);
    }
    const state = await readFinancialState(tx, teacherId);
    assertFinancialIntegrity(state);
    const id = randomUUID();
    await commandAudit(tx, actor, { key: data.idempotencyKey, action: "ENREGISTREMENT_SOLDE_INITIAL", entityType: "SessionCharge", entityId: id,
      reason: data.reason, request, before: state.summary(), after: { teacherId, amount, openingDate: data.openingDate, kind: "OPENING_BALANCE" }, result: { id } });
    await auditContext(tx, data.idempotencyKey);
    await tx.sessionCharge.create({ data: { id, teacherId, kind: "OPENING_BALANCE", sessionId: null, rateAgreementId: null,
      amount: money(amount), openingDate: new Date(`${data.openingDate}T00:00:00Z`), openingReason: data.reason,
      chargedAt: atTunis(data.openingDate, "00:00"), idempotencyKey: data.idempotencyKey } });
    return { id };
  });
}
