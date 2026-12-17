import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { assertTestDatabase, testDatabase } from "../helpers/test-database";
vi.mock("server-only", () => ({}));
import { db as serviceDb } from "@/server/db";
import { setPrivateFinanceAccess } from "../../scripts/docker/private-finance-access";
import { saveFinanceContributor, saveFinanceDebtConfiguration, saveFinanceDebtDecision, saveFinanceEntry, saveFinanceSalaryOverride, saveFinanceSalaryRule, voidFinanceEntry } from "@/services/private-finance";
import { privateFinanceOverview } from "@/services/private-finance-read";
import { createBuvetteCategory, saveBuvetteProduct, createBuvetteOperation, correctBuvetteOperation, saveCopyRates } from "@/services/buvette";
import { buvetteOverview } from "@/services/buvette-read";
import { cancelPayment, correctPayment, getFinancialPeriod, previewPayment, previewPaymentCorrection, recordPayment } from "@/services/payments";
import { createOpeningBalance } from "@/services/opening-balances";
import { tunisDate } from "@/lib/dates";
import { Prisma } from "@/generated/prisma/client";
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
    for (const operation of [() => saveFinanceEntry(entry("EXPENSE", "1", undefined, { activity: "CENTRE" }), secretary), () => saveFinanceContributor(command({ name: "Interdit" }), secretary), () => saveFinanceDebtConfiguration(command({ action: "INITIALIZE", initialAmount: "1", previousId: null, reason: "Test", confirmed: true }), secretary), () => saveFinanceSalaryRule(command({ effectiveMonth: "1950-01", amount: "500", reason: "Test", confirmed: true }), secretary), () => saveFinanceSalaryOverride(command({ month: "1950-01", amount: "500", reason: "Test", confirmed: true }), secretary)]) await expect(operation()).rejects.toMatchObject({ status: 403 });
  });
  it("démarre sans dette ni salaire inventés", async () => {
    const data = await overview(); expect(data.coverage.status).toBe("CONFIGURATION_REQUIRED"); expect(data.debtConfiguration).toBeNull(); expect(data.salary.months[0].expected).toBeNull();
  });
  it("configure une référence, un contributeur et conserve tous les comptes/données existants", async () => {
    const before = await coreFingerprint();
    contributorId = (await saveFinanceContributor(command({ name: "Personne test libre", notes: "Sans compte" }), actor)).id;
    // Fixture representing a reference saved by the previous deployed version.
    debtConfigId = (await db.financeDebtConfiguration.create({ data: { initialAmount: "20000", trackingStartDate: new Date("1950-01-01T00:00:00Z") } })).id;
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
  it("corrige une ancienne référence sans inventer une heure ni modifier sa date", async () => {
    await expect(saveFinanceDebtConfiguration(command({ action: "CORRECT", initialAmount: "0", previousId: null, reason: "Périmé", confirmed: true }), actor)).rejects.toMatchObject({ status: 409 });
    const before = await db.financeEntry.count(), previous = await overview();
    await saveFinanceDebtConfiguration(command({ action: "CORRECT", initialAmount: "0", previousId: debtConfigId, reason: "Correction du montant uniquement", confirmed: true }), actor);
    const data = await overview(); expect(data.debtConfiguration).toMatchObject({ mode: "LEGACY_DATE", initialAmount: "0.000", referenceAt: null, trackingStartDate: "1950-01-01" }); expect(data.coverage.cumulativeContributions).toBe(previous.coverage.cumulativeContributions); expect(data.coverage.cumulativeNet).toBe(previous.coverage.cumulativeNet); expect(await db.financeEntry.count()).toBe(before); expect(await db.financeDebtConfiguration.count()).toBe(1);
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
    const old = await db.financeDebtConfiguration.findUniqueOrThrow({ where: { id: debtConfigId } }); expect(old.initialAmount.toFixed(3)).toBe("20000.000");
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

describe("Dette restante horodatée et vue globale, sur les sources réelles isolées", () => {
  const today = tunisDate().format("YYYY-MM-DD"), yesterday = tunisDate().subtract(1, "day").format("YYYY-MM-DD");
  let teacherId: string, productId: string, oldIncomeId: string, oldReceiptId: string, oldSaleId: string, oldStockId: string, newContributorId: string;
  afterAll(async () => {
    // Neutralize only this fixture's sales in the guarded disposable database.
    // Other integration files verify the absolute buvette cash balance.
    assertTestDatabase();
    if (!productId) return;
    const sales = await db.buvetteOperation.findMany({ where: { kind: "SALE", voidedAt: null, lines: { some: { productId } } } });
    for (const row of sales) await correctBuvetteOperation(row.id, command({ reason: "Fin du scénario financier isolé", confirmed: true }), secretary);
  });
  const global = () => privateFinanceOverview({ mode: "global" }, actor);
  async function configure(action: "INITIALIZE" | "REDEFINE" | "CORRECT", amount: string, extra: Record<string, unknown> = {}) {
    const current = (await global()).debtConfiguration;
    return saveFinanceDebtConfiguration(command({ action, initialAmount: amount, previousId: current?.versionId ?? null, reason: "Vérification de la référence réelle", confirmed: true, ...extra }), actor);
  }
  async function pay(amount: string, paymentDate = today) {
    const input = { teacherId, amount, paymentDate, notes: "Source de test référence" }, preview = await previewPayment(input);
    return recordPayment({ ...input, confirm: true, idempotencyKey: randomUUID(), previewToken: preview.token }, secretary);
  }
  async function correctReceipt(id: string, amount: string) {
    const input = { amount, paymentDate: today, notes: null, reason: "Correction traçable" }, preview = await previewPaymentCorrection(id, { ...input, kind: "PAYMENT" });
    return correctPayment(id, { ...input, confirm: true, idempotencyKey: randomUUID(), previewToken: preview.token }, secretary);
  }
  const sale = (unitPrice: string, occurredAt = new Date().toISOString()) => createBuvetteOperation(command({ kind: "SALE", occurredAt, confirmed: true, lines: [{ productId, quantity: "1", unitPrice }] }), secretary);
  async function decide(rootId: string, included: boolean) {
    const data = await global(), candidate = data.debtParticipation.find(row => row.rootId === rootId)!;
    return saveFinanceDebtDecision(command({ referenceId: data.debtConfiguration!.id, family: candidate.family, rootId, currentId: candidate.currentId, expectedAmount: candidate.amount, previousDecisionId: candidate.decisionId, included, reason: included ? "Nouvelle variation réelle confirmée" : "Historique déjà compris dans la dette", confirmed: true }), actor);
  }

  it("conserve la configuration historique sans conversion et demande une redéfinition explicite", async () => {
    const current = await global(), old = await db.financeDebtConfiguration.findMany(), users = await db.adminUser.findMany();
    expect(current.debtConfiguration).toMatchObject({ mode: "LEGACY_DATE", referenceAt: null, trackingStartDate: "1950-01-01" });
    await expect(configure("INITIALIZE", "20000")).rejects.toMatchObject({ status: 409 });
    expect(await db.financeDebtConfiguration.findMany()).toEqual(old); expect(await db.adminUser.findMany()).toEqual(users); expect(await db.financeDebtReference.count()).toBe(0);
  });
  it("exclut immédiatement tous les anciens profits, pertes, apports et mouvements du même jour", async () => {
    oldIncomeId = (await saveFinanceEntry(entry("INCOME", "5000", today, { activity: "HOUSING", personName: "Ancien résident" }), actor)).id;
    await saveFinanceEntry(entry("EXPENSE", "3000", today, { activity: "AGRICULTURE" }), actor);
    newContributorId = (await saveFinanceContributor(command({ name: "ZZZ Contributeur libre référence" }), actor)).id;
    await saveFinanceEntry(entry("CONTRIBUTION", "2000", today, { contributorId: newContributorId, acknowledged: true }), actor);
    teacherId = (await db.teacher.create({ data: { firstName: "Référence", lastName: randomUUID(), phone: "20000000" } })).id;
    await createOpeningBalance(teacherId, command({ amount: "100000", openingDate: "2020-01-01", reason: "Source isolée", confirmed: true }), secretary);
    oldReceiptId = (await pay("8000")).id;
    const categoryId = (await createBuvetteCategory(command({ name: `Référence ${randomUUID()}` }), actor)).id;
    productId = (await saveBuvetteProduct(command({ name: `Test référence ${randomUUID()}`, categoryId, kind: "RETAIL", salePrice: "2001", unit: "pièce", active: true }), actor)).id;
    oldStockId = (await createBuvetteOperation(command({ kind: "INITIAL_STOCK", occurredAt: `${yesterday}T09:00:00+01:00`, confirmed: true, lines: [{ productId, quantity: "30", totalCost: "30" }] }), secretary)).id;
    oldSaleId = (await sale("2001")).id;
    const before = await coreFingerprint(), entriesBefore = await db.financeEntry.findMany(), configBefore = await db.financeDebtConfiguration.findMany();
    await configure("REDEFINE", "20000", { notes: "Dette réelle après les anciennes opérations" });
    const data = await global();
    expect(data.currentCoverage).toMatchObject({ initial: "20000.000", remaining: "20000.000", cumulativeNet: "0.000", cumulativeContributions: "0.000", newDebts: "0.000", percent: 0, excess: "0.000" });
    expect(data.referenceTotals?.variation).toBe("0.000"); expect(data.debtConfiguration).toMatchObject({ mode: "INSTANT", trackingStartDate: today, notes: "Dette réelle après les anciennes opérations" });
    const persisted = await db.financeDebtReference.findFirstOrThrow(); expect(persisted.referenceAt.toISOString()).toBe(data.debtConfiguration!.referenceAt); expect(persisted.adminId).toBe(actor.id);
    expect(await coreFingerprint()).toEqual(before); expect(await db.financeEntry.findMany()).toEqual(entriesBefore); expect(await db.financeDebtConfiguration.findMany()).toEqual(configBefore);
  });
  it("ignore les filtres même malformés en vue globale et garde les filtres des modules", async () => {
    const data = await global(), attempted = await privateFinanceOverview({ mode: "global", from: "invalid", to: "1900-01-01", year: 9999 }, actor);
    expect(attempted.totals).toEqual(data.totals); expect(attempted.currentCoverage).toEqual(data.currentCoverage); expect(attempted.mode).toBe("GLOBAL"); expect(attempted.period).toMatchObject({ from: "1900-01-01", to: today });
    const oldPeriod = await privateFinanceOverview({ mode: "period", from: "1949-01-01", to: "1949-12-31", year: 1949 }, actor);
    expect(oldPeriod.totals.housing).toBe("0.000"); expect(oldPeriod.currentCoverage).toEqual(data.currentCoverage); expect(oldPeriod.months[0].month).toBe("1949-01");
    expect(data.months.at(-1)!.month).toBe(today.slice(0, 7)); expect(data.cumulative).toEqual(data.totals);
  });
  it("les corrections et annulations des anciennes sources ne changent pas la nouvelle dette", async () => {
    const oldIncome = await db.financeEntry.findUniqueOrThrow({ where: { id: oldIncomeId } });
    const corrected = await saveFinanceEntry(entry("INCOME", "4800", today, { activity: "HOUSING", personName: "Ancien résident", changeReason: "Correction historique uniquement", confirmed: true }), actor, oldIncome.id);
    await voidFinanceEntry(corrected.id, command({ reason: "Annulation historique", confirmed: true }), actor);
    await correctReceipt(oldReceiptId, "7800");
    await correctBuvetteOperation(oldSaleId, command({ reason: "Annulation ancienne vente", confirmed: true }), secretary);
    expect((await global()).currentCoverage).toMatchObject({ remaining: "20000.000", cumulativeNet: "0.000" });
  });
  it("calcule 12000 à partir des nouvelles sources canoniques, sans double buvette ni apports", async () => {
    await pay("3810");
    await saveFinanceSalaryRule(command({ effectiveMonth: today.slice(0, 7), amount: "500", reason: "Salaire courant de test", confirmed: true }), actor);
    await saveFinanceEntry(entry("SALARY_PAYMENT", "500", today, { salaryMonth: today.slice(0, 7) }), actor);
    await saveFinanceEntry(entry("EXPENSE", "310", today, { activity: "CENTRE" }), actor);
    await sale("2001");
    await saveFinanceEntry(entry("INCOME", "5000", today, { activity: "HOUSING", personName: "Résident actuel" }), actor);
    await saveFinanceEntry(entry("EXPENSE", "5000", today, { activity: "AGRICULTURE" }), actor);
    await saveFinanceEntry(entry("CONTRIBUTION", "1000", today, { contributorId: newContributorId, acknowledged: true }), actor);
    await saveFinanceEntry(entry("CONTRIBUTION", "2000", today, { contributorId: newContributorId, acknowledged: true }), actor);
    const before = await coreFingerprint(), data = await global();
    expect(data.referenceTotals).toMatchObject({ centre: "3000.000", buvette: "2000.000", centreIncludingBuvette: "5000.000", housing: "5000.000", agriculture: "-5000.000", net: "5000.000", contributions: "3000.000" });
    expect(data.currentCoverage).toMatchObject({ remaining: "12000.000", totalContribution: "8000.000", percent: 40 });
    expect(data.referenceContributors.find(row => row.id === newContributorId)?.amount).toBe("3000.000"); expect(data.contributors.find(row => row.id === newContributorId)?.cumulative).toBe("5000.000");
    expect(await coreFingerprint()).toEqual(before);
  });
  it("une nouvelle perte agricole mène à 17000 sans créer une nouvelle dette", async () => {
    const debts = await db.financeEntry.count({ where: { kind: "DEBT" } });
    await saveFinanceEntry(entry("EXPENSE", "5000", today, { activity: "AGRICULTURE" }), actor);
    expect((await global()).currentCoverage).toMatchObject({ remaining: "17000.000", newDebts: "0.000" }); expect(await db.financeEntry.count({ where: { kind: "DEBT" } })).toBe(debts);
  });
  it("ajoute une dette sans changer la référence puis la retire par annulation auditée", async () => {
    const before = (await global()).debtConfiguration;
    const input = entry("DEBT", "3000", today, { acknowledged: true }), created = await saveFinanceEntry(input, actor);
    expect((await saveFinanceEntry(input, actor)).id).toBe(created.id);
    expect((await global()).currentCoverage.remaining).toBe("20000.000"); expect((await global()).debtConfiguration).toEqual(before);
    await voidFinanceEntry(created.id, command({ reason: "Obligation annulée", confirmed: true }), actor); expect((await global()).currentCoverage.remaining).toBe("17000.000");
  });
  it("suit les corrections de nouveaux paiements et leurs annulations, exactement une fois", async () => {
    const payment = await pay("1000"); expect((await global()).currentCoverage.remaining).toBe("16000.000");
    const corrected = await correctReceipt(payment.id, "800"); expect((await global()).currentCoverage.remaining).toBe("16200.000");
    const fields = { kind: "CANCELLATION", reason: "Annulation réelle du nouveau paiement" }, preview = await previewPaymentCorrection(corrected.id, fields);
    await cancelPayment(corrected.id, { reason: fields.reason, confirm: true, idempotencyKey: randomUUID(), previewToken: preview.token }, secretary);
    expect((await global()).currentCoverage.remaining).toBe("17000.000");
  });
  it("un remboursement réel d’un ancien revenu peut être saisi comme nouvelle dépense", async () => {
    const refund = await saveFinanceEntry(entry("EXPENSE", "300", today, { activity: "HOUSING", reason: `Remboursement réel lié à ${oldIncomeId}` }), actor);
    expect((await global()).currentCoverage.remaining).toBe("17300.000");
    await voidFinanceEntry(refund.id, command({ reason: "Correction de la saisie du remboursement", confirmed: true }), actor); expect((await global()).currentCoverage.remaining).toBe("17000.000");
  });
  it("isole un antidaté, exige une décision motivée, puis suit ses remplacements", async () => {
    const created = await saveFinanceEntry(entry("EXPENSE", "1000", yesterday, { activity: "AGRICULTURE" }), actor);
    expect((await global()).currentCoverage.remaining).toBe("17000.000"); expect((await global()).debtParticipation.find(row => row.rootId === created.id)?.status).toBe("PENDING");
    await decide(created.id, false); expect((await global()).currentCoverage.remaining).toBe("17000.000");
    await decide(created.id, true); expect((await global()).currentCoverage.remaining).toBe("18000.000");
    const corrected = await saveFinanceEntry(entry("EXPENSE", "800", yesterday, { activity: "AGRICULTURE", changeReason: "Montant réel corrigé", confirmed: true }), actor, created.id);
    expect((await global()).currentCoverage.remaining).toBe("17800.000");
    await voidFinanceEntry(corrected.id, command({ reason: "Annulation du mouvement réel", confirmed: true }), actor); expect((await global()).currentCoverage.remaining).toBe("17000.000");
  });
  it("traite aussi les nouveaux paiements antidatés et la buvette antérieure du même jour", async () => {
    const payment = await pay("60", yesterday), before = await global();
    expect(before.currentCoverage.remaining).toBe("17000.000"); expect(before.debtParticipation.find(row => row.rootId === payment.id)?.family).toBe("RECEIPT");
    await decide(payment.id, true); expect((await global()).currentCoverage.remaining).toBe("16940.000");
    const early = new Date(new Date(before.debtConfiguration!.referenceAt!).getTime() - 1).toISOString(), sold = await sale("50", early);
    expect((await global()).currentCoverage.remaining).toBe("16940.000"); await decide(sold.id, true); expect((await global()).currentCoverage.remaining).toBe("16891.000");
  });
  it("refuse les décisions périmées, anciennes, falsifiées et du compte secrétaire", async () => {
    const current = await global(), sample = current.debtParticipation[0];
    const input = command({ referenceId: current.debtConfiguration!.id, family: sample.family, rootId: sample.rootId, currentId: sample.currentId, expectedAmount: sample.amount, previousDecisionId: sample.decisionId, included: true, reason: "Décision explicite", confirmed: true });
    await expect(saveFinanceDebtDecision(input, secretary)).rejects.toMatchObject({ status: 403 });
    await expect(saveFinanceDebtDecision({ ...input, referenceId: randomUUID() }, actor)).rejects.toMatchObject({ status: 409 });
    await expect(saveFinanceDebtDecision({ ...input, rootId: oldReceiptId }, actor)).rejects.toMatchObject({ status: 409 });
    await expect(saveFinanceDebtDecision({ ...input, expectedAmount: "99999.000" }, actor)).rejects.toMatchObject({ status: 409 });
    const pending = await saveFinanceEntry(entry("EXPENSE", "0.001", yesterday, { activity: "CENTRE" }), actor), fresh = await global(), row = fresh.debtParticipation.find(row => row.rootId === pending.id)!;
    const choice = command({ referenceId: fresh.debtConfiguration!.id, family: row.family, rootId: row.rootId, currentId: row.currentId, expectedAmount: row.amount, previousDecisionId: null, included: false, reason: "Historique confirmé", confirmed: true });
    const results = await Promise.all([saveFinanceDebtDecision(choice, actor), saveFinanceDebtDecision(choice, actor)]); expect(results[0].id).toBe(results[1].id);
    await expect(saveFinanceDebtDecision({ ...choice, idempotencyKey: randomUUID() }, actor)).rejects.toMatchObject({ status: 409 });
  });
  it("redéfinit à 18000 sans supprimer les anciens historiques et corrige sans changer l’instant", async () => {
    const old = await global(), entries = await db.financeEntry.findMany(), oldReferences = await db.financeDebtReference.findMany();
    const input = command({ action: "REDEFINE", initialAmount: "18000", previousId: old.debtConfiguration!.versionId, reason: "Nouvelle dette réelle restante", confirmed: true });
    const responses = await Promise.all([saveFinanceDebtConfiguration(input, actor), saveFinanceDebtConfiguration(input, actor)]); expect(responses[0].id).toBe(responses[1].id);
    const redefined = await global(); expect(redefined.currentCoverage).toMatchObject({ remaining: "18000.000", totalContribution: "0.000", percent: 0 }); expect(redefined.debtParticipation).toHaveLength(0);
    expect(await db.financeEntry.findMany()).toEqual(entries); expect((await db.financeDebtReference.findMany()).slice(0, oldReferences.length)).toEqual(oldReferences);
    await saveFinanceEntry(entry("CONTRIBUTION", "500", today, { contributorId: newContributorId, acknowledged: true }), actor);
    await configure("CORRECT", "22000");
    const corrected = await global(); expect(corrected.currentCoverage.remaining).toBe("21500.000"); expect(corrected.debtConfiguration!.referenceAt).toBe(redefined.debtConfiguration!.referenceAt); expect(corrected.debtHistory.at(-1)!.corrections).toHaveLength(1);
    expect((await db.financeDebtReference.findUniqueOrThrow({ where: { id: redefined.debtConfiguration!.id } })).snapshot).toEqual((await db.financeDebtReference.findUniqueOrThrow({ where: { id: corrected.debtConfiguration!.id } })).snapshot);
    await expect(saveFinanceDebtConfiguration({ ...input, idempotencyKey: randomUUID() }, actor)).rejects.toMatchObject({ status: 409 });
  });
  it("conserve les pertes après couverture et gère correctement une référence nulle", async () => {
    await configure("REDEFINE", "0"); expect((await global()).currentCoverage).toMatchObject({ remaining: "0.000", excess: "0.000", percent: 100 });
    await saveFinanceEntry(entry("EXPENSE", "1.001", today, { activity: "AGRICULTURE" }), actor); expect((await global()).currentCoverage.remaining).toBe("1.001");
    await saveFinanceEntry(entry("CONTRIBUTION", "3.001", today, { contributorId: newContributorId, acknowledged: true }), actor); expect((await global()).currentCoverage).toMatchObject({ remaining: "0.000", excess: "2.000" });
    const debts = await db.financeEntry.count({ where: { kind: "DEBT" } });
    await saveFinanceEntry(entry("EXPENSE", "3", today, { activity: "AGRICULTURE" }), actor); expect((await global()).currentCoverage).toMatchObject({ remaining: "1.000", excess: "0.000" }); expect(await db.financeEntry.count({ where: { kind: "DEBT" } })).toBe(debts);
  });
  it("attend l’écrivain privé en cours et capture son opération dans la référence", async () => {
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; }), ready = new Promise<void>(resolve => { entered = resolve; });
    const writer = db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(736206)::text`;
      const row = await tx.financeEntry.create({ data: { kind: "EXPENSE", activity: "AGRICULTURE", amount: "77", effectiveDate: new Date(`${today}T00:00:00Z`), reason: "Écrivain isolé déjà en cours", recordedById: actor.id } });
      entered(); await gate; return row;
    }, { timeout: 30000 });
    await ready;
    let finished = false; const initialization = configure("REDEFINE", "100").then(value => { finished = true; return value; });
    try { await new Promise(resolve => setTimeout(resolve, 60)); expect(finished).toBe(false); } finally { release(); }
    const [created] = await Promise.all([writer, initialization]);
    const data = await global(), persisted = await db.financeDebtReference.findUniqueOrThrow({ where: { id: data.debtConfiguration!.id } });
    expect((persisted.snapshot as { excludedRoots: string[] }).excludedRoots).toContain(`ENTRY:${created.id}`); expect(data.currentCoverage.remaining).toBe("100.000");
    await saveFinanceEntry(entry("EXPENSE", "1", today, { activity: "AGRICULTURE" }), actor); expect((await global()).currentCoverage.remaining).toBe("101.000");
  });
  it("sérialise une référence et trois sources concurrentes sans perdre ni doubler un mouvement", async () => {
    const [created, payment, sold] = await Promise.all([
      saveFinanceEntry(entry("EXPENSE", "5", today, { activity: "CENTRE" }), actor), pay("7"), sale("10"), configure("REDEFINE", "100"),
    ]);
    const data = await global(), ref = await db.financeDebtReference.findUniqueOrThrow({ where: { id: data.debtConfiguration!.id } }), excluded = new Set((ref.snapshot as { excludedRoots: string[] }).excludedRoots);
    const operation = await db.buvetteOperation.findUniqueOrThrow({ where: { id: sold.id } });
    let delta = new Prisma.Decimal(0);
    if (!excluded.has(`ENTRY:${created.id}`)) delta = delta.minus(5);
    if (!excluded.has(`RECEIPT:${payment.id}`)) delta = delta.plus(7);
    if (!excluded.has(`BUVETTE:${sold.id}`) && operation.occurredAt > ref.referenceAt) delta = delta.plus(9);
    expect(data.currentCoverage.remaining).toBe(new Prisma.Decimal(100).minus(delta).toFixed(3));
  });
  it("garde une situation stable aux lectures, entre filtres et après reconnexion du client DB", async () => {
    const before = await global(); await db.$disconnect();
    const oldPeriod = await privateFinanceOverview({ from: "1950-01-01", to: "1950-01-31", year: 1950 }, actor);
    expect(oldPeriod.currentCoverage).toEqual(before.currentCoverage); expect((await global()).currentCoverage).toEqual(before.currentCoverage);
    expect((await global()).cumulative).toEqual(before.cumulative);
  });
  it("une correction historique de stock ne fuit pas dans la couverture via les révisions FIFO", async () => {
    const before = new Prisma.Decimal((await global()).currentCoverage.remaining!);
    const sold = await sale("4"); expect((await global()).currentCoverage.remaining).toBe(before.minus(3).toFixed(3));
    const historicProfit = (await global()).cumulative.buvette;
    await correctBuvetteOperation(oldStockId, command({ reason: "Coût ancien corrigé sans nouveau mouvement financier", confirmed: true, replacement: { kind: "INITIAL_STOCK", occurredAt: `${yesterday}T09:00:00+01:00`, lines: [{ productId, quantity: "30", totalCost: "60" }] } }), secretary);
    const afterHistory = await global();
    expect(afterHistory.currentCoverage.remaining).toBe(before.minus(3).toFixed(3)); expect(afterHistory.cumulative.buvette).not.toBe(historicProfit);
    expect(afterHistory.debtParticipation.find(row => row.rootId === sold.id)?.historicalAdjustment).toBe("1.000");
    const next = await sale("4"); expect((await global()).currentCoverage.remaining).toBe(before.minus(5).toFixed(3));
    const corrected = await correctBuvetteOperation(sold.id, command({ reason: "Prix de la nouvelle vente corrigé", confirmed: true, replacement: { kind: "SALE", occurredAt: new Date().toISOString(), lines: [{ productId, quantity: "1", unitPrice: "5" }] } }), secretary);
    expect((await global()).currentCoverage.remaining).toBe(before.minus(6).toFixed(3));
    await correctBuvetteOperation(corrected.replacementId!, command({ reason: "Annulation de la nouvelle vente", confirmed: true }), secretary);
    expect((await global()).currentCoverage.remaining).toBe(before.minus(2).toFixed(3));
    await correctBuvetteOperation(next.id, command({ reason: "Annulation du test de vente suivante", confirmed: true }), secretary); expect((await global()).currentCoverage.remaining).toBe(before.toFixed(3));
  });
  it("inclut les photocopies, pertes et dépenses de buvette sans doubler leurs coûts", async () => {
    const before = new Prisma.Decimal((await global()).currentCoverage.remaining!);
    await saveCopyRates(command({ blackWhite: "0.501", color: "1.002" }), secretary);
    const copy = await createBuvetteOperation(command({ kind: "COPY", occurredAt: new Date().toISOString(), confirmed: true, lines: [{ copyKind: "BLACK_WHITE", quantity: "2" }] }), secretary);
    expect((await global()).currentCoverage.remaining).toBe(before.minus("1.002").toFixed(3));
    const loss = await createBuvetteOperation(command({ kind: "LOSS", occurredAt: new Date().toISOString(), confirmed: true, reason: "DAMAGED", lines: [{ productId, quantity: "1" }] }), secretary);
    const expense = await createBuvetteOperation(command({ kind: "EXPENSE", occurredAt: new Date().toISOString(), confirmed: true, reason: "Dépense réelle buvette", amount: "3.003" }), secretary);
    expect((await global()).currentCoverage.remaining).toBe(before.plus("4.001").toFixed(3));
    for (const id of [expense.id, loss.id, copy.id]) await correctBuvetteOperation(id, command({ reason: "Fin du scénario isolé de coûts", confirmed: true }), secretary);
    expect((await global()).currentCoverage.remaining).toBe(before.toFixed(3));
  });
  it("protège les nouvelles références, corrections et décisions contre les modifications directes", async () => {
    const reference = await db.financeDebtReference.findFirstOrThrow(), correction = await db.financeDebtCorrection.findFirstOrThrow(), decision = await db.financeDebtDecision.findFirstOrThrow();
    await expect(db.financeDebtReference.update({ where: { id: reference.id }, data: { initialAmount: "0" } })).rejects.toBeDefined();
    await expect(db.financeDebtCorrection.delete({ where: { id: correction.id } })).rejects.toBeDefined();
    await expect(db.financeDebtDecision.update({ where: { id: decision.id }, data: { included: false } })).rejects.toBeDefined();
    await expect(configure("CORRECT", "100", { confirmed: false })).rejects.toBeDefined();
    const current = (await global()).debtConfiguration!;
    await expect(saveFinanceDebtConfiguration(command({ action: "CORRECT", initialAmount: "0", previousId: current.versionId, reason: "Interdit", confirmed: true }), secretary)).rejects.toMatchObject({ status: 403 });
  });
});
