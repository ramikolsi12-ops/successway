import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { assertTestDatabase, testDatabase } from "../helpers/test-database";

vi.mock("server-only", () => ({}));
import { db as serviceDatabase } from "@/server/db";
import { createOpeningBalance } from "@/services/opening-balances";
import { cancelPayment, correctPayment, getProfessorFinance, previewPayment, previewPaymentCorrection, recordPayment } from "@/services/payments";
import { financialLedger, readFinancialOverview, readMonthlyFinancialOverview } from "@/services/financial-read";
import { professorDetails } from "@/services/professors";
import { atTunis, addDays } from "@/lib/scheduling";
import { tunisDate } from "@/lib/dates";
import { dashboardMonth } from "@/lib/dashboard";

const database = testDatabase();
const today = tunisDate().format("YYYY-MM-DD");
let actor: { id: string };
beforeAll(async () => { assertTestDatabase(); actor = { id: (await database.adminUser.findFirstOrThrow()).id }; });
afterAll(async () => { await database.$disconnect(); await serviceDatabase.$disconnect(); });
async function professor() {
  return database.teacher.create({ data: { firstName: "Reprise", lastName: randomUUID(), phone: "20000000" } });
}
const openingInput = (overrides = {}) => ({ amount: "200.000", openingDate: today, reason: "Ancien impayé du registre papier", idempotencyKey: randomUUID(), confirmed: true, ...overrides });
async function opening(teacherId: string) { return createOpeningBalance(teacherId, openingInput(), actor); }
async function pay(teacherId: string, amount: string, paymentDate = today) {
  const input = { teacherId, amount, paymentDate, notes: null };
  const preview = await previewPayment(input);
  return recordPayment({ ...input, previewToken: preview.token, idempotencyKey: randomUUID(), confirm: true }, actor);
}
async function sessionCharge(teacherId: string) {
  const room = await database.classroom.create({ data: { name: `Reprise ${randomUUID()}` } });
  return database.$transaction(async tx => {
    const session = await tx.teachingSession.create({ data: { teacherId, classroomId: room.id, startAt: atTunis(today, "08:00"), endAt: atTunis(today, "10:00"),
      status: "TERMINEE", rateSnapshot: "20.000", priceOverride: "20.000", rateOverrideReason: "Séance de vérification", completedAt: new Date() } });
    return tx.sessionCharge.create({ data: { teacherId, sessionId: session.id, amount: "20.000", pricingSource: "EXCEPTIONNEL", chargedAt: new Date(), idempotencyKey: randomUUID() } });
  });
}

describe("Reprise de l’ancien solde impayé", () => {
  it("reprend 200 DT sans séance ni faux encaissement et les conserve dans tous les soldes globaux", async () => {
    const teacher = await professor();
    const created = await opening(teacher.id);
    const finance = await getProfessorFinance(teacher.id);
    expect(finance.integrityIssues).toEqual([]);
    expect(finance.summary).toMatchObject({ totalDue: "200.000", totalReceived: "0.000", remaining: "200.000", unpaidSessions: 0, partiallyPaidSessions: 0, paidSessions: 0 });
    expect(finance.completedSessions).toBe(0); expect(finance.payments).toHaveLength(0);
    expect(finance.charges[0]).toMatchObject({ id: created.id, kind: "OPENING_BALANCE", sessionId: null, agendaId: null, openingDate: today, classroomName: null, amount: "200.000" });
    expect(await database.teachingSession.count({ where: { teacherId: teacher.id } })).toBe(0);
    expect((await financialLedger(teacher.id)).summary().remaining).toBe("200.000");
    expect((await professorDetails(teacher.id)).monthlyActivity).toHaveLength(0);
    const overview = await database.$transaction(tx => readFinancialOverview(tx, today, today));
    expect(overview.issues).toEqual([]); expect(overview.summaries.get(teacher.id)).toEqual(finance.summary);
    const audit = await database.auditLog.findFirstOrThrow({ where: { entityId: created.id, action: "ENREGISTREMENT_SOLDE_INITIAL" } });
    expect(audit.adminId).toBe(actor.id); expect(audit.reason).toBe("Ancien impayé du registre papier");
  });

  it("enregistre 50 DT, laisse 150 DT, puis solde les 150 DT sans augmenter les compteurs de séances", async () => {
    const teacher = await professor(); await opening(teacher.id);
    await pay(teacher.id, "50.000");
    const partial = await getProfessorFinance(teacher.id);
    expect(partial.summary).toMatchObject({ totalReceived: "50.000", remaining: "150.000", partiallyPaidSessions: 0 });
    expect(partial.charges[0]).toMatchObject({ status: "PARTIELLE", paid: "50.000", remaining: "150.000" });
    expect(partial.payments[0].allocations[0]).toMatchObject({ kind: "OPENING_BALANCE", valid: true, amount: "50.000", classroomName: null });
    await pay(teacher.id, "150.000");
    const settled = await getProfessorFinance(teacher.id);
    expect(settled.summary).toMatchObject({ totalReceived: "200.000", remaining: "0.000", paidSessions: 0 });
    expect(settled.integrityIssues).toEqual([]);
    await expect(previewPayment({ teacherId: teacher.id, amount: "0.001", paymentDate: today })).rejects.toMatchObject({ status: 409 });
  });

  it("règle l’ancien impayé avant les nouvelles séances, et garde les corrections/annulations auditées", async () => {
    const teacher = await professor(); const originalOpening = await opening(teacher.id); const session = await sessionCharge(teacher.id);
    const receipt = await pay(teacher.id, "210.000");
    let finance = await getProfessorFinance(teacher.id);
    expect(finance.charges.find(c => c.id === originalOpening.id)).toMatchObject({ paid: "200.000", remaining: "0.000" });
    expect(finance.charges.find(c => c.id === session.id)).toMatchObject({ paid: "10.000", remaining: "10.000" });
    expect(finance.summary).toMatchObject({ remaining: "10.000", partiallyPaidSessions: 1, paidSessions: 0 });
    const fields = { amount: "50.000", paymentDate: today, notes: null, reason: "Correction du montant encaissé" };
    const preview = await previewPaymentCorrection(receipt.id, { ...fields, kind: "PAYMENT" });
    const corrected = await correctPayment(receipt.id, { ...fields, previewToken: preview.token, idempotencyKey: randomUUID(), confirm: true }, actor);
    finance = await getProfessorFinance(teacher.id); expect(finance.summary.remaining).toBe("170.000"); expect(finance.integrityIssues).toEqual([]);
    const cancellation = await previewPaymentCorrection(corrected.id, { kind: "CANCELLATION", reason: "Annulation de vérification" });
    await cancelPayment(corrected.id, { reason: "Annulation de vérification", previewToken: cancellation.token, idempotencyKey: randomUUID(), confirm: true }, actor);
    expect((await getProfessorFinance(teacher.id)).summary.remaining).toBe("220.000");
    expect((await database.sessionCharge.findUniqueOrThrow({ where: { id: originalOpening.id } })).amount.toFixed(3)).toBe("200.000");
    expect((await database.professorPayment.findUniqueOrThrow({ where: { id: receipt.id } })).amount.toFixed(3)).toBe("210.000");
  });

  it("ne compte pas la reprise comme revenu de séances du mois et compte son règlement comme encaissement", async () => {
    const teacher = await professor(); await opening(teacher.id); await pay(teacher.id, "50.000");
    const period = dashboardMonth(today.slice(0, 7));
    const view = await database.$transaction(tx => readMonthlyFinancialOverview(tx, period.startDate, period.endDate));
    expect(view.globalSummaries.get(teacher.id)).toMatchObject({ totalDue: "200.000", totalReceived: "50.000", remaining: "150.000" });
    expect(view.summaries.get(teacher.id)).toMatchObject({ totalDue: "0.000", remaining: "0.000", paidSessions: 0 });
    expect((await professorDetails(teacher.id)).monthlyActivity).toEqual([{ month: today.slice(0, 7), completedSessions: 0, due: null, received: "50.000" }]);
  });

  it("est idempotente, sérialise les créations concurrentes et refuse une deuxième reprise", async () => {
    const teacher = await professor(), input = openingInput();
    const results = await Promise.all([createOpeningBalance(teacher.id, input, actor), createOpeningBalance(teacher.id, input, actor)]);
    expect(results[0].id).toBe(results[1].id);
    expect(await database.sessionCharge.count({ where: { teacherId: teacher.id, kind: "OPENING_BALANCE" } })).toBe(1);
    await expect(createOpeningBalance(teacher.id, openingInput(), actor)).rejects.toMatchObject({ status: 409 });
  });

  it("refuse une reprise après des paiements, même annulés", async () => {
    const teacher = await professor(); await sessionCharge(teacher.id); const receipt = await pay(teacher.id, "10.000");
    await expect(opening(teacher.id)).rejects.toMatchObject({ status: 409 });
    const reason = "Annulation de vérification"; const preview = await previewPaymentCorrection(receipt.id, { kind: "CANCELLATION", reason });
    await cancelPayment(receipt.id, { reason, previewToken: preview.token, idempotencyKey: randomUUID(), confirm: true }, actor);
    await expect(opening(teacher.id)).rejects.toMatchObject({ status: 409 });
  });

  it("refuse dates futures, montants nuls/négatifs, précision excessive et absence de confirmation", async () => {
    const teacher = await professor();
    for (const fields of [{ amount: "0" }, { amount: "-1" }, { amount: "20.0001" }, { openingDate: addDays(today, 1) }, { confirmed: false }, { reason: "" }]) {
      await expect(createOpeningBalance(teacher.id, openingInput(fields), actor)).rejects.toThrow();
    }
    expect(await database.sessionCharge.count({ where: { teacherId: teacher.id } })).toBe(0);
  });

  it("refuse un paiement ou une correction datés avant la reprise", async () => {
    const teacher = await professor(); await opening(teacher.id);
    await expect(previewPayment({ teacherId: teacher.id, amount: "50.000", paymentDate: addDays(today, -1) })).rejects.toThrow();
    const receipt = await pay(teacher.id, "50.000");
    await expect(previewPaymentCorrection(receipt.id, { kind: "PAYMENT", amount: "50.000", paymentDate: addDays(today, -1), reason: "Date incorrecte" })).rejects.toThrow();
  });

  it("protège la reprise contre insertion SQL sans audit, réécriture et suppression", async () => {
    const teacher = await professor();
    await expect(database.sessionCharge.create({ data: { teacherId: teacher.id, kind: "OPENING_BALANCE", amount: "200.000", openingDate: new Date(today), openingReason: "Insertion directe", chargedAt: new Date(), idempotencyKey: randomUUID() } })).rejects.toThrow();
    const created = await opening(teacher.id);
    await expect(database.sessionCharge.update({ where: { id: created.id }, data: { amount: "300.000" } })).rejects.toThrow();
    await expect(database.sessionCharge.update({ where: { id: created.id }, data: { openingDate: new Date(addDays(today, -1)) } })).rejects.toThrow();
    await expect(database.sessionCharge.delete({ where: { id: created.id } })).rejects.toThrow();
    expect((await getProfessorFinance(teacher.id)).summary.remaining).toBe("200.000");
  });

  it("garde les protections SQL de date, de plafond et de professeur des affectations", async () => {
    const teacher = await professor(), another = await professor(); const created = await opening(teacher.id);
    for (const sample of [{ teacherId: teacher.id, amount: "10.000", date: addDays(today, -1) }, { teacherId: teacher.id, amount: "201.000", date: today }, { teacherId: another.id, amount: "10.000", date: today }]) {
      await expect(database.$transaction(async tx => {
        const payment = await tx.professorPayment.create({ data: { teacherId: sample.teacherId, amount: sample.amount, paymentDate: new Date(sample.date), idempotencyKey: randomUUID() } });
        await tx.paymentAllocation.create({ data: { paymentId: payment.id, chargeId: created.id, amount: sample.amount, idempotencyKey: randomUUID() } });
      })).rejects.toThrow();
    }
    expect(await database.professorPayment.count({ where: { teacherId: { in: [teacher.id, another.id] } } })).toBe(0);
  });
});
