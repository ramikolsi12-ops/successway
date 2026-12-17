import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { assertTestDatabase, testDatabase } from "../helpers/test-database";
vi.mock("server-only", () => ({}));
import { db as serviceDb } from "@/server/db";
import { setPrivateFinanceAccess } from "../../scripts/docker/private-finance-access";
import { saveFinanceContributor, saveFinanceDebtConfiguration, saveFinanceEntry, saveFinanceSalaryOverride, saveFinanceSalaryRule, voidFinanceEntry } from "@/services/private-finance";
import { privateFinanceOverview } from "@/services/private-finance-read";
import { createBuvetteCategory, saveBuvetteProduct, createBuvetteOperation, correctBuvetteOperation } from "@/services/buvette";
import { buvetteOverview } from "@/services/buvette-read";
import { getFinancialPeriod, previewPayment, recordPayment } from "@/services/payments";
import { createOpeningBalance } from "@/services/opening-balances";
import { tunisDate } from "@/lib/dates";
const db = testDatabase();
let actor: { id: string }, secretary: { id: string; identifier: string }, contributorId: string, debtConfigId: string;
const command = (extra: Record<string, unknown>) => ({ idempotencyKey: randomUUID(), ...extra });
const entry = (kind: string, amount: string, date = "1950-01-10", extra: Record<string, unknown> = {}) => command({ kind, amount, effectiveDate: date, reason: "Saisie privée test", ...extra });
const overview = (from = "1950-01-01", to = "1950-12-31", year = 1950) => privateFinanceOverview({ from, to, year }, actor);
const grant = (identifier: string, active = true) => setPrivateFinanceAccess({ connectionString: assertTestDatabase(), identifier, confirmedIdentifier: identifier, databaseName: "centre_formation_test", grant: active });
async function coreFingerprint() {
  return db.$queryRaw`SELECT md5(jsonb_build_object('users',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "AdminUser" t),'rooms',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "Classroom" t),'teachers',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "Teacher" t),'sessions',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "TeachingSession" t),'charges',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "SessionCharge" t),'receipts',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "ProfessorPayment" t),'allocations',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "PaymentAllocation" t),'settings',(SELECT jsonb_agg(to_jsonb(t) ORDER BY key) FROM "AppSetting" t),'buvette',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "BuvetteOperation" t),'stock',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "BuvetteStockLot" t),'cash',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "BuvetteCashMovement" t),'audit',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "AuditLog" t))::text) AS fingerprint`;
}
beforeAll(async () => {
  const admin = await db.adminUser.findUniqueOrThrow({ where: { identifier: "administrateur" } }); actor = { id: admin.id };
  secretary = await db.adminUser.create({ data: { identifier: `private-secretary-${randomUUID()}`, displayName: "Secrétaire", passwordHash: admin.passwordHash }, select: { id: true, identifier: true } });
  await grant("administrateur");
});
afterAll(async () => { await db.$disconnect(); await serviceDb.$disconnect(); });

describe("Gestion privée : sources, droits, exactitude et historique", () => {
  it("refuse le compte secrétaire pour toutes les lectures et écritures de service", async () => {
    await expect(privateFinanceOverview({}, secretary)).rejects.toMatchObject({ status: 403 });
    for (const operation of [() => saveFinanceEntry(entry("EXPENSE", "1", undefined, { activity: "CENTRE" }), secretary), () => saveFinanceContributor(command({ name: "Interdit" }), secretary), () => saveFinanceDebtConfiguration(command({ initialAmount: "1", trackingStartDate: "1950-01-01", previousId: null, reason: "Test", confirmed: true }), secretary), () => saveFinanceSalaryRule(command({ effectiveMonth: "1950-01", amount: "500", reason: "Test", confirmed: true }), secretary), () => saveFinanceSalaryOverride(command({ month: "1950-01", amount: "500", reason: "Test", confirmed: true }), secretary)]) await expect(operation()).rejects.toMatchObject({ status: 403 });
  });
  it("démarre sans dette ni salaire inventés", async () => {
    const data = await overview(); expect(data.coverage.status).toBe("CONFIGURATION_REQUIRED"); expect(data.debtConfiguration).toBeNull(); expect(data.salary.months[0].expected).toBeNull();
  });
  it("configure une référence, un contributeur et conserve tous les comptes/données existants", async () => {
    const before = await coreFingerprint();
    contributorId = (await saveFinanceContributor(command({ name: "Personne test libre", notes: "Sans compte" }), actor)).id;
    debtConfigId = (await saveFinanceDebtConfiguration(command({ initialAmount: "20000", trackingStartDate: "1950-01-01", previousId: null, reason: "Reprise initiale", confirmed: true }), actor)).id;
    expect(await coreFingerprint()).toEqual(before);
    expect((await overview()).coverage).toMatchObject({ remaining: "20000.000", percent: 0 });
  });
  it("reprend les bénéfices signés du logement et de l’agriculture avec trois décimales", async () => {
    await saveFinanceEntry(entry("INCOME", "6000.001", undefined, { activity: "HOUSING", personName: "Résident papier", concernedMonth: "1949-12" }), actor);
    await saveFinanceEntry(entry("EXPENSE", "1000.001", undefined, { activity: "HOUSING", reason: "Charges logement" }), actor);
    await saveFinanceEntry(entry("INCOME", "2000", undefined, { activity: "AGRICULTURE", personName: "Acheteur" }), actor);
    await saveFinanceEntry(entry("EXPENSE", "7000", undefined, { activity: "AGRICULTURE", reason: "Irrigation libre" }), actor);
    expect((await overview()).totals).toMatchObject({ housing: "5000.000", agriculture: "-5000.000", net: "0.000" });
  });
  it("cumule plusieurs apports, évite les doubles clics et refuse la réutilisation d’une clé", async () => {
    const input = entry("CONTRIBUTION", "1000", undefined, { contributorId, acknowledged: true });
    const ids = await Promise.all([saveFinanceEntry(input, actor), saveFinanceEntry(input, actor)]); expect(ids[0].id).toBe(ids[1].id);
    await saveFinanceEntry(entry("CONTRIBUTION", "2000", undefined, { contributorId, acknowledged: true }), actor);
    await expect(saveFinanceEntry({ ...input, amount: "2" }, actor)).rejects.toMatchObject({ status: 409 });
    const data = await overview(); expect(data.coverage.remaining).toBe("17000.000"); expect(data.totals.net).toBe("0.000"); expect(data.contributors[0]).toMatchObject({ period: "3000.000", count: 2, cumulativeCount: 2 });
  });
  it("permet des opérations légitimes de mêmes montant et date avec des clés distinctes", async () => {
    const a = await saveFinanceEntry(entry("EXPENSE", "1", "1950-02-01", { activity: "CENTRE" }), actor), b = await saveFinanceEntry(entry("EXPENSE", "1", "1950-02-01", { activity: "CENTRE" }), actor);
    expect(a.id).not.toBe(b.id); expect((await overview("1950-02-01", "1950-02-28")).totals.centre).toBe("-2.000");
  });
  it("configure un salaire prévu sans créer de dépense, puis paie partiellement sur la date effective", async () => {
    await saveFinanceSalaryRule(command({ effectiveMonth: "1950-01", amount: "500", reason: "Début salaire", confirmed: true }), actor);
    expect((await overview("1950-01-01", "1950-01-31")).totals.salaryPaid).toBe("0.000");
    await saveFinanceEntry(entry("SALARY_PAYMENT", "200.001", "1950-02-02", { salaryMonth: "1950-01" }), actor);
    const jan = await overview("1950-01-01", "1950-01-31"), feb = await overview("1950-02-01", "1950-02-28");
    expect(jan.totals.salaryPaid).toBe("0.000"); expect(jan.salary.months[0]).toMatchObject({ expected: "500.000", paid: "200.001", remaining: "299.999", status: "PARTIAL" }); expect(feb.totals.salaryPaid).toBe("200.001");
    expect(jan.salary.payments).toHaveLength(1); expect(jan.salary.payments[0]).toMatchObject({ salaryMonth: "1950-01", effectiveDate: "1950-02-02", amount: "200.001" });
  });
  it("refuse un trop-payé même lors de paiements concurrents, puis permet la complétion exacte", async () => {
    const results = await Promise.allSettled([saveFinanceEntry(entry("SALARY_PAYMENT", "299.999", "1950-02-03", { salaryMonth: "1950-01" }), actor), saveFinanceEntry(entry("SALARY_PAYMENT", "299.999", "1950-02-03", { salaryMonth: "1950-01" }), actor)]);
    expect(results.filter(row => row.status === "fulfilled")).toHaveLength(1); expect(results.filter(row => row.status === "rejected")).toHaveLength(1);
    expect((await overview()).salary.months[0]).toMatchObject({ paid: "500.000", remaining: "0.000", status: "PAID" });
  });
  it("refuse une exception inférieure au payé et une diminution permanente incohérente", async () => {
    await expect(saveFinanceSalaryOverride(command({ month: "1950-01", amount: "499.999", reason: "Refus", confirmed: true }), actor)).rejects.toMatchObject({ status: 409 });
    const rule = (await overview()).salary.rules[0];
    await expect(saveFinanceSalaryRule(command({ effectiveMonth: "1950-01", amount: "400", reason: "Refus", confirmed: true, expectedUpdatedAt: rule.updatedAt }), actor)).rejects.toMatchObject({ status: 409 });
    expect((await overview()).salary.months[0].expected).toBe("500.000");
  });
  it("applique une exception uniquement à un mois et un nouveau défaut aux mois suivants", async () => {
    await saveFinanceSalaryOverride(command({ month: "1950-03", amount: "450", reason: "Absence", confirmed: true }), actor);
    await saveFinanceSalaryRule(command({ effectiveMonth: "1950-04", amount: "600", reason: "Augmentation", confirmed: true }), actor);
    let data = await overview(); expect(data.salary.months.slice(1, 5).map(row => row.expected)).toEqual(["500.000", "450.000", "600.000", "600.000"]);
    const override = data.salary.overrides[0];
    await saveFinanceSalaryOverride(command({ month: "1950-03", amount: null, reason: "Retour défaut", confirmed: true, expectedUpdatedAt: override.updatedAt }), actor);
    data = await overview(); expect(data.salary.months[2]).toMatchObject({ expected: "500.000", overridden: false });
    await expect(saveFinanceSalaryOverride(command({ month: "1949-01", amount: "1", reason: "Sans défaut", confirmed: true }), actor)).rejects.toMatchObject({ status: 409 });
  });
  it("corrige une ancienne écriture avec original préservé et recalcul de tous les mois suivants", async () => {
    const original = await saveFinanceEntry(entry("INCOME", "100", "1950-01-15", { activity: "AGRICULTURE" }), actor);
    const before = (await overview()).coverage.remaining;
    const corrected = await saveFinanceEntry(entry("INCOME", "110", "1950-01-15", { activity: "AGRICULTURE", changeReason: "Correction papier", confirmed: true }), actor, original.id);
    const row = await db.financeEntry.findUniqueOrThrow({ where: { id: original.id } }); expect(row.amount.toFixed(3)).toBe("100.000"); expect(row.voidedAt).not.toBeNull();
    expect((await db.financeEntry.findUniqueOrThrow({ where: { id: corrected.id } })).replacesId).toBe(original.id);
    const after = await overview(); expect(Number(before) - Number(after.coverage.remaining)).toBe(10); expect(after.months[0].end.remaining).not.toBe(before);
    await voidFinanceEntry(corrected.id, command({ reason: "Annulation documentée", confirmed: true }), actor);
    expect((await overview()).entries.find(row => row.id === corrected.id)?.voidReason).toBe("Annulation documentée");
    await expect(saveFinanceEntry(entry("INCOME", "120", "1950-01-15", { activity: "AGRICULTURE", changeReason: "Correction répétée", confirmed: true }), actor, original.id)).rejects.toMatchObject({ status: 409 });
  });
  it("conserve les contributeurs inactifs, refuse leurs nouveaux apports et trace les modifications", async () => {
    const before = (await overview()).contributors.find(row => row.id === contributorId)!;
    await saveFinanceContributor(command({ name: before.name, notes: "Conservé", active: false, expectedUpdatedAt: before.updatedAt, changeReason: "Fin des apports", confirmed: true }), actor, contributorId);
    await expect(saveFinanceEntry(entry("CONTRIBUTION", "1", undefined, { contributorId, acknowledged: true }), actor)).rejects.toMatchObject({ status: 409 });
    expect((await overview()).contributors.find(row => row.id === contributorId)).toMatchObject({ active: false, cumulative: "3000.000" });
    await expect(db.financeContributor.delete({ where: { id: contributorId } })).rejects.toBeDefined();
  });
  it("n’ajoute pas deux fois une nouvelle dette et ne la convertit pas en charge", async () => {
    const before = await overview();
    const input = entry("DEBT", "3000", "1950-04-01", { reason: "Obligation supplémentaire", activity: "CENTRE", personName: "Créancier", acknowledged: true });
    await saveFinanceEntry(input, actor); await saveFinanceEntry(input, actor);
    const after = await overview(); expect(after.totals.net).toBe(before.totals.net); expect(after.coverage.newDebts).toBe("3000.000"); expect(after.coverage.reference).toBe("23000.000");
  });
  it("versionne la configuration, refuse une correction concurrente et conserve l’historique antérieur", async () => {
    await expect(saveFinanceDebtConfiguration(command({ initialAmount: "0", trackingStartDate: "1950-01-01", previousId: null, reason: "Périmé", confirmed: true }), actor)).rejects.toMatchObject({ status: 409 });
    const before = await db.financeEntry.count();
    debtConfigId = (await saveFinanceDebtConfiguration(command({ initialAmount: "0", trackingStartDate: "1950-03-01", previousId: debtConfigId, reason: "Correction date de reprise", confirmed: true }), actor)).id;
    const data = await overview(); expect(data.coverage).toMatchObject({ reference: "3000.000", cumulativeContributions: "0.000", remaining: "3000.000", percent: 0 }); expect(data.months[0].end.status).toBe("NOT_STARTED"); expect(await db.financeEntry.count()).toBe(before); expect(await db.financeDebtConfiguration.count()).toBe(2);
  });
  it("recalcule le profit de buvette depuis sa source canonique sans copier ventes ni caisse", async () => {
    const categoryId = (await createBuvetteCategory(command({ name: `Finance source ${randomUUID()}` }), actor)).id;
    const productId = (await saveBuvetteProduct(command({ name: `Source ${randomUUID()}`, categoryId, kind: "RETAIL", unit: "pièce", salePrice: "2", lowStockThreshold: "1", active: true }), actor)).id;
    await createBuvetteOperation(command({ kind: "INITIAL_STOCK", occurredAt: "1950-05-01T09:00:00+01:00", confirmed: true, lines: [{ productId, quantity: "10", totalCost: "10" }] }), secretary);
    const sale = await createBuvetteOperation(command({ kind: "SALE", occurredAt: "1950-05-02T09:00:00+01:00", confirmed: true, lines: [{ productId, quantity: "2" }] }), secretary);
    const existing = await buvetteOverview({ from: "1950-05-01", to: "1950-05-31" });
    expect((await overview("1950-05-01", "1950-05-31")).totals).toMatchObject({ buvette: existing.statistics.netProfit, net: "2.000", centre: "0.000" });
    const count = await db.financeEntry.count();
    await correctBuvetteOperation(sale.id, command({ reason: "Annulation source", confirmed: true }), secretary);
    expect((await overview("1950-05-01", "1950-05-31")).totals.buvette).toBe("0.000"); expect(await db.financeEntry.count()).toBe(count);
  });
  it("lit les encaissements effectifs des professeurs sans dupliquer leurs charges ni toucher au FIFO", async () => {
    const teacher = await db.teacher.create({ data: { firstName: "Lecture privée", lastName: randomUUID(), phone: "20000000" } });
    await createOpeningBalance(teacher.id, command({ amount: "100", openingDate: "1950-06-01", reason: "Reprise test", confirmed: true }), secretary);
    const input = { teacherId: teacher.id, amount: "60.001", paymentDate: "1950-06-02", notes: "Encaissement existant" };
    const preview = await previewPayment(input);
    await recordPayment({ ...input, confirm: true, idempotencyKey: randomUUID(), previewToken: preview.token }, secretary);
    const period = await getFinancialPeriod({ from: "1950-06-01", to: "1950-06-30" });
    const before = await coreFingerprint(), data = await overview("1950-06-01", "1950-06-30");
    expect(data.totals.receipts).toBe(period.cashReceived); expect(data.totals.centre).toBe("60.001"); expect(await coreFingerprint()).toEqual(before);
  });
  it("n’inclut aucune opération future dans le bilan courant et conserve les reports annuels", async () => {
    const data = await privateFinanceOverview({ from: "1950-01-01", to: "2199-12-31", year: 1951 }, actor);
    expect(data.period.effectiveTo).toBe(tunisDate().format("YYYY-MM-DD")); expect(data.months[0].start.signed).toBe(data.months[0].end.signed);
    await expect(saveFinanceEntry(entry("EXPENSE", "1", "2199-01-01", { activity: "CENTRE" }), actor)).rejects.toBeDefined();
  });
  it("protège les originaux, audits et configuration contre les modifications/suppressions directes", async () => {
    const original = await db.financeEntry.findFirstOrThrow();
    await expect(db.financeEntry.update({ where: { id: original.id }, data: { amount: "9" } })).rejects.toBeDefined();
    await expect(db.financeAudit.deleteMany()).rejects.toBeDefined(); await expect(db.financeDebtConfiguration.deleteMany()).rejects.toBeDefined();
    const old = await db.financeDebtConfiguration.findUniqueOrThrow({ where: { id: debtConfigId } }); expect(old.initialAmount.toFixed(3)).toBe("0.000");
  });
  it("revérifie la révocation côté serveur et n’accorde jamais cet accès au deuxième compte automatiquement", async () => {
    const before = await db.adminUser.findMany({ orderBy: { id: "asc" } });
    await expect(grant(secretary.identifier)).rejects.toThrow(/autre compte/);
    await grant("administrateur", false); await expect(overview()).rejects.toMatchObject({ status: 403 });
    await expect(saveFinanceEntry(entry("EXPENSE", "1", undefined, { activity: "CENTRE" }), actor)).rejects.toMatchObject({ status: 403 });
    await grant("administrateur"); expect(await db.adminUser.findMany({ orderBy: { id: "asc" } })).toEqual(before);
  });
  it("permet de révoquer une capacité détenue par un compte devenu inactif sans le réactiver", async () => {
    const original = await db.adminUser.findUniqueOrThrow({ where: { id: actor.id } });
    const temporary = await db.adminUser.create({ data: { identifier: `owner-transfer-${randomUUID()}`, displayName: "Propriétaire temporaire de test", passwordHash: original.passwordHash } });
    await grant("administrateur", false); await grant(temporary.identifier);
    await db.adminUser.update({ where: { id: temporary.id }, data: { active: false } });
    await grant(temporary.identifier, false);
    expect((await db.adminUser.findUniqueOrThrow({ where: { id: temporary.id } })).active).toBe(false);
    expect((await db.privateFinanceGrant.findUniqueOrThrow({ where: { adminId: temporary.id } })).active).toBe(false);
    await expect(grant(temporary.identifier)).rejects.toThrow(/inactif/);
    await grant("administrateur");
  });
});
