import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testDatabase } from "../helpers/test-database";
import { Prisma } from "@/generated/prisma/client";
vi.mock("server-only", () => ({}));
import { db as serviceDb } from "@/server/db";
import { createBuvetteCategory, saveBuvetteProduct, createBuvetteOperation, correctBuvetteOperation, saveCopyRates } from "@/services/buvette";
import { buvetteOverview, getBuvetteOperation } from "@/services/buvette-read";
import type { OperationKind, ProductKind } from "@/types/buvette";
const db = testDatabase();
let actor: { id: string }, secretary: { id: string }, categoryId: string, openingId: string;
beforeAll(async () => {
  actor = await db.adminUser.findUniqueOrThrow({ where: { identifier: "administrateur" }, select: { id: true } });
  const original = await db.adminUser.findUniqueOrThrow({ where: { id: actor.id } });
  secretary = await db.adminUser.create({ data: { identifier: `secretaire-buvette-${randomUUID()}`, displayName: "Secrétaire", passwordHash: original.passwordHash }, select: { id: true } });
  categoryId = (await createBuvetteCategory({ name: `Buvette test ${randomUUID()}`, idempotencyKey: randomUUID() }, actor)).id;
});
afterAll(async () => { await db.$disconnect(); await serviceDb.$disconnect(); });
function command(kind: OperationKind, date: string, extra: Record<string, unknown> = {}) { return { kind, occurredAt: `${date}T10:00:00+01:00`, idempotencyKey: randomUUID(), confirmed: true, ...extra }; }
async function product(kind: ProductKind = "RETAIL", price = "1.000") {
  return (await saveBuvetteProduct({ name: `${kind} ${randomUUID()}`, kind, categoryId, salePrice: kind === "RETAIL" ? price : null, unit: "pièce", lowStockThreshold: "2", active: true, idempotencyKey: randomUUID() }, actor)).id;
}
const overview = (from: string, to = from) => buvetteOverview({ from, to });
async function initial(id: string, quantity: string, cost: string, date: string) { return createBuvetteOperation(command("INITIAL_STOCK", date, { lines: [{ productId: id, quantity, totalCost: cost }] }), actor); }
async function snapshotCentre() {
  return db.$queryRaw`SELECT md5(jsonb_build_object('users',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "AdminUser" t),'rooms',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "Classroom" t),'teachers',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "Teacher" t),'rates',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "ProfessorRateAgreement" t),'schedules',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "RecurrenceSchedule" t),'sessions',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "TeachingSession" t),'charges',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "SessionCharge" t),'payments',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "ProfessorPayment" t),'allocations',(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM "PaymentAllocation" t),'settings',(SELECT jsonb_agg(to_jsonb(t) ORDER BY key) FROM "AppSetting" t))::text) AS fingerprint`;
}
describe("Buvette : stock FIFO, caisse indépendante et historique", () => {
  it("reprend le stock et la caisse sans vente, dépense ni changement du centre", async () => {
    const teacher = await db.teacher.create({ data: { firstName: "Centre", lastName: randomUUID(), phone: "20000000" } });
    const room = await db.classroom.findUniqueOrThrow({ where: { name: "Salle 1" } });
    await db.$transaction(async tx => {
      const session = await tx.teachingSession.create({ data: { teacherId: teacher.id, classroomId: room.id, startAt: new Date("2000-01-04T09:00:00Z"), endAt: new Date("2000-01-04T10:00:00Z"), status: "TERMINEE", completedAt: new Date("2000-01-04T10:00:00Z"), rateSnapshot: "2", priceOverride: "2", rateOverrideReason: "Fixture historique conservée" } });
      const charge = await tx.sessionCharge.create({ data: { teacherId: teacher.id, sessionId: session.id, amount: "2", pricingSource: "EXCEPTIONNEL", chargedAt: new Date("2000-01-04T10:00:00Z"), idempotencyKey: randomUUID() } });
      const payment = await tx.professorPayment.create({ data: { teacherId: teacher.id, paymentDate: new Date("2000-01-05"), amount: "1", idempotencyKey: randomUUID() } });
      await tx.paymentAllocation.create({ data: { paymentId: payment.id, chargeId: charge.id, amount: "1", idempotencyKey: randomUUID() } });
    });
    const before = await snapshotCentre(), id = await product();
    await initial(id, "50", "40", "2001-01-01");
    openingId = (await createBuvetteOperation(command("OPENING_CASH", "2001-01-01", { amount: "100" }), actor)).id;
    const data = await overview("2001-01-01");
    expect(data.statistics).toMatchObject({ purchases: "0.000", revenue: "0.000", netProfit: "0.000" });
    expect(data.products.find(row => row.id === id)).toMatchObject({ quantity: "50.000", value: "40.000", status: "AVAILABLE" });
    expect(data.currentCash).toBe("100.000"); expect(await snapshotCentre()).toEqual(before);
    await expect(createBuvetteOperation(command("OPENING_CASH", "2001-01-01", { amount: "100" }), actor)).rejects.toThrow(/déjà/);
  });
  it("enregistre un achat mixte, une vente et les deux photocopies : caisse78 et bons coûts", async () => {
    const brownie = await product(), water = await product(), paper = await product("CONSUMABLE");
    const buy = await createBuvetteOperation(command("PURCHASE", "2001-02-01", { supplier: "Fournisseur exemple", lines: [{ productId: brownie, quantity: "50", totalCost: "40" }, { productId: water, quantity: "10", totalCost: "5" }, { productId: paper, quantity: "10", totalCost: "5" }] }), secretary);
    expect((await getBuvetteOperation(buy.id)).amount).toBe("50.000");
    await createBuvetteOperation(command("SALE", "2001-02-02", { lines: [{ productId: brownie, quantity: "20" }] }), secretary);
    await saveCopyRates({ blackWhite: "0.100", color: "0.500", idempotencyKey: randomUUID() }, actor);
    const copies = await createBuvetteOperation(command("COPY", "2001-02-02", { lines: [{ copyKind: "BLACK_WHITE", quantity: "30" }, { copyKind: "COLOR", quantity: "10" }] }), secretary);
    expect((await getBuvetteOperation(copies.id)).recordedById).toBe(secretary.id);
    const data = await overview("2001-02-01", "2001-02-28");
    expect(data.currentCash).toBe("78.000");
    expect(data.statistics).toMatchObject({ sales: "20.000", copies: "8.000", blackWhite: "3.000", color: "5.000", cogs: "16.000", consumables: "5.000", revenue: "28.000", grossProfit: "12.000", netProfit: "7.000", openingBalance: "100.000", closingBalance: "78.000" });
    expect(data.products.find(row => row.id === brownie)).toMatchObject({ quantity: "30.000", value: "24.000" });
    await createBuvetteOperation(command("LOSS", "2001-02-03", { reason: "DEFECTIVE", lines: [{ productId: brownie, quantity: "3" }] }), actor);
    const after = await overview("2001-02-01", "2001-02-28");
    expect(after.currentCash).toBe("78.000"); expect(after.statistics).toMatchObject({ retailLoss: "2.400", netProfit: "4.600" });
    expect(after.products.find(row => row.id === brownie)).toMatchObject({ quantity: "27.000", value: "21.600" });
  });
  it("termine le stock, refuse les dépassements et recalcule le statut au réapprovisionnement", async () => {
    const id = await product(); await initial(id, "5", "4", "2001-03-01");
    const count = await db.buvetteOperation.count();
    await expect(createBuvetteOperation(command("SALE", "2001-03-02", { lines: [{ productId: id, quantity: "6" }] }), actor)).rejects.toThrow("Stock insuffisant");
    expect(await db.buvetteOperation.count()).toBe(count);
    await createBuvetteOperation(command("SALE", "2001-03-02", { lines: [{ productId: id, quantity: "5" }] }), actor);
    expect((await overview("2001-03-02")).products.find(row => row.id === id)).toMatchObject({ quantity: "0.000", value: "0.000", status: "EMPTY" });
    await createBuvetteOperation(command("PURCHASE", "2001-03-03", { lines: [{ productId: id, quantity: "1", totalCost: "0.500" }] }), actor);
    expect((await overview("2001-03-03")).products.find(row => row.id === id)?.status).toBe("LOW");
  });
  it("ne vend pas les consommables et ne les compte pas deux fois en dépense", async () => {
    const id = await product("CONSUMABLE");
    await createBuvetteOperation(command("PURCHASE", "2001-04-01", { lines: [{ productId: id, quantity: "10", totalCost: "10" }] }), actor);
    const before = await overview("2001-04-01", "2001-04-30");
    await expect(createBuvetteOperation(command("SALE", "2001-04-02", { lines: [{ productId: id, quantity: "1" }] }), secretary)).rejects.toThrow("ne peut jamais être vendu");
    await createBuvetteOperation(command("CONSUMPTION", "2001-04-02", { lines: [{ productId: id, quantity: "2" }] }), secretary);
    await createBuvetteOperation(command("LOSS", "2001-04-03", { reason: "DAMAGED", lines: [{ productId: id, quantity: "1" }] }), secretary);
    const after = await overview("2001-04-01", "2001-04-30");
    expect(after.currentCash).toBe(before.currentCash); expect(after.statistics).toMatchObject({ consumables: "10.000", consumableLoss: "1.000", netProfit: "-10.000" });
    expect(after.products.find(row => row.id === id)).toMatchObject({ quantity: "7.000", value: "7.000" });
  });
  it("conserve les versions FIFO après une reprise antérieure et les prix historiques après changement de tarif", async () => {
    const id = await product("RETAIL", "2");
    await createBuvetteOperation(command("PURCHASE", "2001-05-02", { lines: [{ productId: id, quantity: "10", totalCost: "20" }] }), actor);
    const sale = await createBuvetteOperation(command("SALE", "2001-05-03", { lines: [{ productId: id, quantity: "5" }] }), actor);
    expect((await getBuvetteOperation(sale.id)).projection.cogs).toBe("10.000");
    await initial(id, "10", "10", "2001-05-01");
    const after = await getBuvetteOperation(sale.id);
    expect(after.projection.cogs).toBe("5.000"); expect(after.revisions.map(row => row.payload.cogs)).toEqual(["5.000", "10.000"]);
    const row = (await overview("2001-05-01", "2001-05-31")).products.find(value => value.id === id)!;
    await saveBuvetteProduct({ name: row.name, categoryId, kind: "RETAIL", salePrice: "3", unit: "pièce", lowStockThreshold: "2", active: true, idempotencyKey: randomUUID() }, actor, id);
    await createBuvetteOperation(command("CASH_IN", "2001-05-04", { amount: "1", reason: "Apport sans effet FIFO" }), actor);
    const stable = await getBuvetteOperation(sale.id);
    expect(stable.lines[0].unitPrice).toBe("2.000"); expect(stable.amount).toBe("10.000"); expect(stable.revisions).toHaveLength(2);
  });
  it("refuse l’annulation d’un achat dont les unités ont déjà été vendues", async () => {
    const id = await product();
    const buy = await createBuvetteOperation(command("PURCHASE", "2001-06-01", { lines: [{ productId: id, quantity: "3", totalCost: "2" }] }), actor);
    await createBuvetteOperation(command("SALE", "2001-06-02", { lines: [{ productId: id, quantity: "2" }] }), actor);
    const before = await overview("2001-06-01", "2001-06-30"), corrections = await db.buvetteCorrection.count();
    await expect(correctBuvetteOperation(buy.id, { idempotencyKey: randomUUID(), reason: "Achat saisi par erreur", confirmed: true }, actor)).rejects.toThrow("Stock insuffisant");
    expect((await getBuvetteOperation(buy.id)).voidedAt).toBeNull(); expect(await db.buvetteCorrection.count()).toBe(corrections); expect((await overview("2001-06-01", "2001-06-30")).currentCash).toBe(before.currentCash);
  });
  it("corrige puis annule une vente avec contre-écritures et original conservé", async () => {
    const id = await product("RETAIL", "2"); await initial(id, "10", "5", "2001-07-01");
    const sale = await createBuvetteOperation(command("SALE", "2001-07-02", { lines: [{ productId: id, quantity: "3" }] }), secretary);
    const before = await getBuvetteOperation(sale.id);
    const fixed = await correctBuvetteOperation(sale.id, { idempotencyKey: randomUUID(), confirmed: true, reason: "Deux pièces et non trois", replacement: { kind: "SALE", occurredAt: before.occurredAt, lines: [{ productId: id, quantity: "2", unitPrice: "2" }] } }, actor);
    const original = await getBuvetteOperation(sale.id);
    expect(original.lines).toEqual(before.lines); expect(original.voidedAt).not.toBeNull(); expect(original.correction?.adminName).toBeTruthy();
    let data = await overview("2001-07-01", "2001-07-30"); expect(data.statistics).toMatchObject({ sales: "4.000", cogs: "1.000", netProfit: "3.000" });
    expect(data.products.find(row => row.id === id)?.quantity).toBe("8.000");
    await correctBuvetteOperation(fixed.replacementId!, { idempotencyKey: randomUUID(), confirmed: true, reason: "Vente annulée définitivement" }, secretary);
    data = await overview("2001-07-01", "2001-07-30"); expect(data.statistics.sales).toBe("0.000"); expect(data.products.find(row => row.id === id)?.quantity).toBe("10.000");
  });
  it("respecte les dates de Tunis et garde les anciens prix des photocopies", async () => {
    await saveCopyRates({ blackWhite: "0.100", color: "0.500", idempotencyKey: randomUUID() }, actor);
    const copy = await createBuvetteOperation(command("COPY", "2001-07-31", { occurredAt: "2001-08-01T00:30:00+01:00", lines: [{ copyKind: "BLACK_WHITE", quantity: "10" }] }), secretary);
    await saveCopyRates({ blackWhite: "0.200", color: "0.800", idempotencyKey: randomUUID() }, secretary);
    expect((await getBuvetteOperation(copy.id)).amount).toBe("1.000");
    expect((await overview("2001-08-01")).statistics.copies).toBe("1.000"); expect((await overview("2001-07-31")).statistics.copies).toBe("0.000");
    const other = await createBuvetteOperation(command("COPY", "2001-08-02", { lines: [{ copyKind: "BLACK_WHITE", quantity: "10" }] }), secretary);
    expect((await getBuvetteOperation(other.id)).amount).toBe("2.000");
  });
  it("sépare les apports, retraits et véritables dépenses du bénéfice", async () => {
    await createBuvetteOperation(command("CASH_IN", "2001-09-01", { amount: "20", reason: "Apport du responsable" }), actor);
    await createBuvetteOperation(command("CASH_OUT", "2001-09-02", { amount: "15", reason: "Remise au responsable" }), secretary);
    await createBuvetteOperation(command("EXPENSE", "2001-09-03", { amount: "2", reason: "Frais de livraison" }), secretary);
    const data = await overview("2001-09-01", "2001-09-30");
    expect(data.statistics).toMatchObject({ revenue: "0.000", expenses: "2.000", netProfit: "-2.000" });
    expect(new Prisma.Decimal(data.statistics.closingBalance).minus(data.statistics.openingBalance).toFixed(3)).toBe("3.000");
    const month = await overview("2001-02-01", "2001-02-28"); expect(month.currentCash).toBe(data.currentCash); expect(month.products.map(row => row.quantity)).toEqual(data.products.map(row => row.quantity));
  });
  it("sérialise les ventes simultanées et les doubles soumissions", async () => {
    const id = await product(); await initial(id, "5", "4", "2001-10-01");
    const results = await Promise.allSettled([actor, secretary].map(user => createBuvetteOperation(command("SALE", "2001-10-02", { lines: [{ productId: id, quantity: "4" }] }), user)));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect((await overview("2001-10-01", "2001-10-31")).products.find(row => row.id === id)?.quantity).toBe("1.000");
    const input = command("SALE", "2001-10-03", { lines: [{ productId: id, quantity: "1" }] });
    const [a, b] = await Promise.all([createBuvetteOperation(input, actor), createBuvetteOperation(input, actor)]); expect(a.id).toBe(b.id);
    expect(await db.buvetteCashMovement.count({ where: { operationId: a.id } })).toBe(1);
    await expect(createBuvetteOperation({ ...input, lines: [{ productId: id, quantity: "2" }] }, actor)).rejects.toThrow("clé");
  });
  it("protège aussi la cohérence et l’historique au niveau PostgreSQL", async () => {
    const operation = await db.buvetteOperation.findFirstOrThrow({ where: { kind: "SALE", voidedAt: null } });
    await expect(db.buvetteOperation.update({ where: { id: operation.id }, data: { amount: "999" } })).rejects.toThrow();
    await expect(db.buvetteOperation.delete({ where: { id: operation.id } })).rejects.toThrow();
    const lot = await db.buvetteStockLot.findFirstOrThrow({ where: { remainingQuantity: { gt: 0 } } });
    await expect(db.buvetteStockLot.update({ where: { id: lot.id }, data: { remainingQuantity: "-1" } })).rejects.toThrow();
    await expect(db.buvetteStockLot.update({ where: { id: lot.id }, data: { remainingQuantity: "0", remainingCost: "0" } })).rejects.toThrow();
    await expect(db.buvetteStockLot.delete({ where: { id: lot.id } })).rejects.toThrow();
    await expect(db.buvetteProduct.update({ where: { id: lot.productId }, data: { kind: "CONSUMABLE", salePrice: null } })).rejects.toThrow();
    const cash = await db.buvetteCashMovement.findFirstOrThrow(); await expect(db.buvetteCashMovement.update({ where: { id: cash.id }, data: { amount: "1" } })).rejects.toThrow();
  });
  it("corrige le solde initial par contre-écriture sans ajouter un deuxième solde actif", async () => {
    const fixed = await correctBuvetteOperation(openingId, { idempotencyKey: randomUUID(), confirmed: true, reason: "Recomptage physique du fond initial", replacement: { kind: "OPENING_CASH", occurredAt: "2001-01-01T10:00:00+01:00", amount: "150", lines: [] } }, actor);
    expect(fixed.replacementId).toBeTruthy(); expect(await db.buvetteOperation.count({ where: { kind: "OPENING_CASH", voidedAt: null } })).toBe(1);
    expect((await overview("2001-01-01")).statistics.closingBalance).toBe("150.000");
  });
  it("corrige un achat utilisé si le stock reste cohérent, avec révision du coût vendu", async () => {
    const id = await product();
    const purchase = await createBuvetteOperation(command("PURCHASE", "2002-01-01", { lines: [{ productId: id, quantity: "3", totalCost: "2" }] }), actor);
    const sale = await createBuvetteOperation(command("SALE", "2002-01-02", { lines: [{ productId: id, quantity: "1" }] }), actor);
    const invalid = { idempotencyKey: randomUUID(), confirmed: true, reason: "Quantité corrigée trop faible", replacement: { kind: "PURCHASE", occurredAt: "2002-01-01T10:00:00+01:00", lines: [{ productId: id, quantity: "0.500", totalCost: "1" }] } };
    await expect(correctBuvetteOperation(purchase.id, invalid, secretary)).rejects.toThrow("Stock insuffisant");
    expect((await getBuvetteOperation(purchase.id)).voidedAt).toBeNull();
    await correctBuvetteOperation(purchase.id, { ...invalid, idempotencyKey: randomUUID(), reason: "Coût total corrigé du fournisseur", replacement: { ...invalid.replacement, lines: [{ productId: id, quantity: "3", totalCost: "3" }] } }, secretary);
    const after = await getBuvetteOperation(sale.id);
    expect(after.projection.cogs).toBe("1.000"); expect(after.revisions.map(row => row.payload.cogs)).toEqual(["1.000", "0.667"]);
    expect(after.projection.cause).toMatchObject({ adminId: secretary.id, operationId: purchase.id, reason: "Coût total corrigé du fournisseur" });
    expect((await overview("2002-01-01", "2002-01-31")).statistics).toMatchObject({ purchases: "3.000", sales: "1.000", cogs: "1.000", netProfit: "0.000" });
  });
  it("protège l’unité historique et refuse une vente nouvelle d’un produit désactivé", async () => {
    const id = await product(); await initial(id, "2", "1", "2002-02-01");
    const row = (await overview("2002-02-01")).products.find(product => product.id === id)!;
    const fields = { name: row.name, kind: "RETAIL", categoryId, unit: "paquet", salePrice: "1", lowStockThreshold: "2", active: true, idempotencyKey: randomUUID() };
    await expect(saveBuvetteProduct(fields, secretary, id)).rejects.toThrow("unité");
    await saveBuvetteProduct({ ...fields, unit: "pièce", active: false, idempotencyKey: randomUUID() }, secretary, id);
    await expect(createBuvetteOperation(command("SALE", "2002-02-02", { lines: [{ productId: id, quantity: "1" }] }), actor)).rejects.toThrow("inactif");
    await createBuvetteOperation(command("LOSS", "2002-02-02", { reason: "EXPIRED", lines: [{ productId: id, quantity: "1" }] }), actor);
    expect((await overview("2002-02-02")).products.find(product => product.id === id)).toMatchObject({ quantity: "1.000", status: "INACTIVE" });
    expect((await buvetteOverview({ from: "2002-02-01", to: "2002-02-28", state: "ACTIVE", productId: id })).history.items.every(operation => operation.voidedAt === null)).toBe(true);
  });
  it("refuse aussi en SQL un prix de vente manquant pour une marchandise", async () => {
    const id = await product();
    await expect(db.buvetteProduct.update({ where: { id }, data: { salePrice: null } })).rejects.toThrow();
    expect((await db.buvetteProduct.findUniqueOrThrow({ where: { id } })).salePrice?.toFixed(3)).toBe("1.000");
  });
});
