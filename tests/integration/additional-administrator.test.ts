import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { assertTestDatabase, testDatabase } from "../helpers/test-database";

vi.mock("server-only", () => ({}));

import { createAdministratorAccount } from "../../scripts/docker/create-admin";
import { db as serviceDatabase } from "@/server/db";
import { verifyPassword } from "@/lib/password";
import { atTunis } from "@/lib/scheduling";
import { authenticateAdministrator } from "@/services/authentication";
import { invalidateAdministratorSession } from "@/services/account-security";
import { createClassroom } from "@/services/classrooms";

const connectionString = assertTestDatabase();
const database = testDatabase();
afterAll(async () => { await database.$disconnect(); await serviceDatabase.$disconnect(); });

function accountInput() {
  return { connectionString, identifier: `assistant-${randomUUID().slice(0, 8)}`, displayName: "Administrateur supplémentaire", password: `Test-isole-${randomUUID()}!` };
}

async function paidHistoricalFixture() {
  return database.$transaction(async tx => {
    const teacher = await tx.teacher.create({ data: { firstName: "Historique", lastName: randomUUID(), phone: "20000000" } });
    const room = await tx.classroom.create({ data: { name: `Historique administrateurs ${randomUUID()}` } });
    const agreement = await tx.professorRateAgreement.create({ data: { teacherId: teacher.id, pricePerSession: "20.125", startDate: new Date("2010-01-01"), endDate: new Date("2010-01-04") } });
    const recurrence = await tx.recurrenceSeries.create({ data: { description: "Série historique de vérification" } });
    await tx.recurrenceSchedule.create({ data: { recurrenceId: recurrence.id, teacherId: teacher.id, classroomId: room.id, weekday: 1,
      startMinute: 600, endMinute: 630, startDate: new Date("2010-01-04"), endDate: new Date("2010-01-04") } });
    const session = await tx.teachingSession.create({ data: { teacherId: teacher.id, classroomId: room.id, recurrenceId: recurrence.id,
      occurrenceWeek: new Date("2010-01-04"), originalDate: new Date("2010-01-04"), startAt: atTunis("2010-01-04", "10:00"), endAt: atTunis("2010-01-04", "10:30"),
      status: "TERMINEE", rateAgreementId: agreement.id, rateSnapshot: "20.125", completedAt: atTunis("2010-01-04", "10:30") } });
    const charge = await tx.sessionCharge.create({ data: { teacherId: teacher.id, sessionId: session.id, rateAgreementId: agreement.id,
      amount: "20.125", chargedAt: atTunis("2010-01-04", "10:30"), idempotencyKey: randomUUID() } });
    const receipt = await tx.professorPayment.create({ data: { teacherId: teacher.id, paymentDate: new Date("2010-01-05"), amount: "20.125", idempotencyKey: randomUUID() } });
    await tx.paymentAllocation.create({ data: { paymentId: receipt.id, chargeId: charge.id, amount: "20.125", idempotencyKey: randomUUID() } });
  });
}

/** Fingerprint every row, including timestamps and settings, without dumping business values on failure. */
function businessSnapshot() {
  return database.$queryRaw<{ entity: string; count: number; fingerprint: string }[]>`
    SELECT 'Teacher' AS entity, COUNT(*)::int AS count, md5(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id)::text,'[]')) AS fingerprint FROM "Teacher" r
    UNION ALL SELECT 'Classroom',COUNT(*)::int,md5(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id)::text,'[]')) FROM "Classroom" r
    UNION ALL SELECT 'ProfessorRateAgreement',COUNT(*)::int,md5(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id)::text,'[]')) FROM "ProfessorRateAgreement" r
    UNION ALL SELECT 'RecurrenceSeries',COUNT(*)::int,md5(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id)::text,'[]')) FROM "RecurrenceSeries" r
    UNION ALL SELECT 'RecurrenceSchedule',COUNT(*)::int,md5(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id)::text,'[]')) FROM "RecurrenceSchedule" r
    UNION ALL SELECT 'TeachingSession',COUNT(*)::int,md5(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id)::text,'[]')) FROM "TeachingSession" r
    UNION ALL SELECT 'SessionCharge',COUNT(*)::int,md5(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id)::text,'[]')) FROM "SessionCharge" r
    UNION ALL SELECT 'ProfessorPayment',COUNT(*)::int,md5(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id)::text,'[]')) FROM "ProfessorPayment" r
    UNION ALL SELECT 'PaymentAllocation',COUNT(*)::int,md5(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id)::text,'[]')) FROM "PaymentAllocation" r
    UNION ALL SELECT 'AppSetting',COUNT(*)::int,md5(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.key)::text,'[]')) FROM "AppSetting" r
    UNION ALL SELECT 'LoginAttempt',COUNT(*)::int,md5(COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.identifier)::text,'[]')) FROM "LoginAttempt" r
    ORDER BY entity`;
}

describe("Création explicite d’un administrateur supplémentaire", () => {
  it("normalise le nouvel identifiant, conserve les comptes et données existants et permet sa connexion", async () => {
    await paidHistoricalFixture();
    const originalAccounts = await database.adminUser.findMany({ orderBy: { id: "asc" } });
    const originalBusiness = await businessSnapshot();
    expect(originalBusiness.filter(table => table.entity !== "LoginAttempt").every(table => table.count > 0)).toBe(true);
    const originalAudits = await database.auditLog.findMany({ orderBy: { id: "asc" } });
    const input = accountInput();
    const result = await createAdministratorAccount({ ...input, identifier: `  ${input.identifier.toUpperCase()}  ` });
    expect(result).toEqual({ id: expect.any(String), identifier: input.identifier, displayName: input.displayName });
    expect(result).not.toHaveProperty("passwordHash"); expect(result).not.toHaveProperty("password");
    expect(await database.adminUser.count()).toBe(originalAccounts.length + 1);
    expect(await database.adminUser.findMany({ where: { id: { in: originalAccounts.map(account => account.id) } }, orderBy: { id: "asc" } })).toEqual(originalAccounts);
    expect(await businessSnapshot()).toEqual(originalBusiness);
    const creation = await database.auditLog.findMany({ where: { action: "CREATION_COMPTE_ADMIN", entityType: "AdminUser", entityId: result.id } });
    expect(creation).toHaveLength(1);
    const afterAudits = await database.auditLog.findMany({ orderBy: { id: "asc" } });
    expect(afterAudits.filter(log => log.id !== creation[0].id)).toEqual(originalAudits);
    expect(creation[0].after).toMatchObject({ identifier: result.identifier, displayName: input.displayName, fullAccess: true });
    const stored = await database.adminUser.findUniqueOrThrow({ where: { id: result.id } });
    expect(stored).toMatchObject({ active: true, sessionVersion: 1, identifier: input.identifier, displayName: input.displayName });
    expect(stored.passwordHash).not.toBe(input.password);
    expect(await verifyPassword(input.password, stored.passwordHash)).toBe(true);
    expect(JSON.stringify(creation)).not.toContain(input.password);
    expect(JSON.stringify(creation)).not.toContain(stored.passwordHash);
    expect(JSON.stringify(creation)).not.toContain("scrypt$");
    expect(await authenticateAdministrator({ identifier: result.identifier.toUpperCase(), password: input.password })).toMatchObject({ id: result.id, name: input.displayName, sessionVersion: 1 });
    expect(await database.adminUser.findMany({ where: { id: { in: originalAccounts.map(account => account.id) } }, orderBy: { id: "asc" } })).toEqual(originalAccounts);
  });

  it("refuse un identifiant déjà utilisé sans modifier son mot de passe, sa fiche ni ses audits", async () => {
    const input = accountInput();
    const created = await createAdministratorAccount(input);
    const original = await database.adminUser.findUniqueOrThrow({ where: { id: created.id } });
    const count = await database.adminUser.count();
    const auditCount = await database.auditLog.count();
    await expect(createAdministratorAccount({ ...input, identifier: input.identifier.toUpperCase(), displayName: "Nom de remplacement refusé", password: `Autre-${randomUUID()}!` })).rejects.toThrow(/existe déjà/);
    expect(await database.adminUser.findUniqueOrThrow({ where: { id: created.id } })).toEqual(original);
    expect(await database.adminUser.count()).toBe(count);
    expect(await database.auditLog.count()).toBe(auditCount);
    expect(await verifyPassword(input.password, original.passwordHash)).toBe(true);
  });

  it("ne remplace ni ne réactive un compte désactivé qui porte le même identifiant", async () => {
    const input = accountInput();
    const created = await createAdministratorAccount(input);
    const inactive = await database.adminUser.update({ where: { id: created.id }, data: { active: false } });
    const count = await database.adminUser.count();
    await expect(createAdministratorAccount({ ...input, password: `Refuse-${randomUUID()}!` })).rejects.toThrow(/existe déjà/);
    expect(await database.adminUser.findUniqueOrThrow({ where: { id: created.id } })).toEqual(inactive);
    expect(await database.adminUser.count()).toBe(count);
    expect(await database.auditLog.count({ where: { action: "CREATION_COMPTE_ADMIN", entityId: created.id } })).toBe(1);
    expect(await authenticateAdministrator({ identifier: input.identifier, password: input.password })).toBeNull();
  });

  it("ne crée qu’un compte et un audit lors de deux créations concurrentes du même identifiant", async () => {
    const first = accountInput();
    const second = { ...first, identifier: first.identifier.toUpperCase(), displayName: "Autre demande concurrente", password: `Concurrent-${randomUUID()}!` };
    const count = await database.adminUser.count();
    const results = await Promise.allSettled([createAdministratorAccount(first), createAdministratorAccount(second)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
    const account = await database.adminUser.findUniqueOrThrow({ where: { identifier: first.identifier } });
    expect(await database.adminUser.count()).toBe(count + 1);
    expect(await database.auditLog.count({ where: { action: "CREATION_COMPTE_ADMIN", entityType: "AdminUser", entityId: account.id } })).toBe(1);
    const winningInput = results[0].status === "fulfilled" ? first : second;
    const rejectedInput = results[0].status === "fulfilled" ? second : first;
    expect(account.displayName).toBe(winningInput.displayName);
    expect(await verifyPassword(winningInput.password, account.passwordHash)).toBe(true);
    expect(await verifyPassword(rejectedInput.password, account.passwordHash)).toBe(false);
  });

  it("révoque séparément les sessions de deux nouveaux comptes sans toucher au compte initial", async () => {
    const original = await database.adminUser.findUniqueOrThrow({ where: { identifier: "administrateur" } });
    const first = await createAdministratorAccount(accountInput());
    const second = await createAdministratorAccount(accountInput());
    const firstBefore = await database.adminUser.findUniqueOrThrow({ where: { id: first.id } });
    const secondBefore = await database.adminUser.findUniqueOrThrow({ where: { id: second.id } });
    await invalidateAdministratorSession(first.id, firstBefore.sessionVersion);
    expect((await database.adminUser.findUniqueOrThrow({ where: { id: first.id } })).sessionVersion).toBe(firstBefore.sessionVersion + 1);
    expect(await database.adminUser.findUniqueOrThrow({ where: { id: second.id } })).toEqual(secondBefore);
    await invalidateAdministratorSession(first.id, firstBefore.sessionVersion);
    expect((await database.adminUser.findUniqueOrThrow({ where: { id: first.id } })).sessionVersion).toBe(firstBefore.sessionVersion + 1);
    await invalidateAdministratorSession(second.id, secondBefore.sessionVersion);
    expect((await database.adminUser.findUniqueOrThrow({ where: { id: second.id } })).sessionVersion).toBe(secondBefore.sessionVersion + 1);
    expect((await database.adminUser.findUniqueOrThrow({ where: { id: first.id } })).sessionVersion).toBe(firstBefore.sessionVersion + 1);
    expect(await database.adminUser.findUniqueOrThrow({ where: { id: original.id } })).toEqual(original);
    expect(await database.auditLog.count({ where: { action: "DECONNEXION", adminId: first.id } })).toBe(1);
    expect(await database.auditLog.count({ where: { action: "DECONNEXION", adminId: second.id } })).toBe(1);
  });

  it("attribue les opérations existantes à l’identifiant du nouvel administrateur authentifié", async () => {
    const input = accountInput();
    const created = await createAdministratorAccount(input);
    const authenticated = await authenticateAdministrator({ identifier: created.identifier, password: input.password });
    expect(authenticated?.id).toBe(created.id);
    const room = await createClassroom({ name: `Administrateur ${randomUUID()}`, description: "Vérification de l’attribution", active: true }, { id: authenticated!.id });
    expect(await database.auditLog.findFirst({ where: { action: "CREATION_SALLE", entityId: room.id, adminId: created.id } })).not.toBeNull();
  });
});
