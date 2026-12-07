import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { BusinessError } from "@/lib/business-error";
import { money } from "@/lib/money";
import { boundedAmount, replayBuvette, stableJson } from "@/lib/buvette-ledger";
import { categorySchema, productSchema, copyRatesSchema, operationSchema, correctionSchema, type BuvetteOperationInput } from "@/validations/buvette";
import { uuidSchema } from "@/validations/management";
import { audit, missingRecord, type Actor, type Transaction } from "@/services/management-shared";
import { operationLabels, type LedgerOperation, type OperationProjection } from "@/types/buvette";

const D = Prisma.Decimal.clone({ precision: 48 });
const keyOf = (name: string) => name.normalize("NFKD").replace(/\p{M}/gu, "").trim().replace(/\s+/g, " ").toLocaleLowerCase("fr-TN");
export const operationRelations = { lines: { orderBy: { id: "asc" as const } }, revisions: { orderBy: { version: "desc" as const }, take: 1 } };
type StoredOperation = Prisma.BuvetteOperationGetPayload<{ include: typeof operationRelations }>;
export function ledgerOperation(row: StoredOperation): LedgerOperation {
  return { id: row.id, kind: row.kind, occurredAt: row.occurredAt.toISOString(), createdAt: row.createdAt.toISOString(), amount: row.amount.toFixed(3), cashAmount: row.cashAmount.toFixed(3), voidedAt: row.voidedAt?.toISOString() ?? null,
    lines: row.lines.map(line => ({ id: line.id, productId: line.productId, productName: line.productName, productKind: line.productKind, copyKind: line.copyKind, quantity: line.quantity.toFixed(3), unitPrice: line.unitPrice.toFixed(3), amount: line.amount.toFixed(3), newSalePrice: line.newSalePrice?.toFixed(3) ?? null })) };
}

/** Dedicated lock: buvette writes never take the professor-payments lock. */
async function command<T extends Prisma.InputJsonObject>(key: string, action: string, input: unknown, actor: Actor, work: (tx: Transaction) => Promise<T>): Promise<T> {
  const requestHash = createHash("sha256").update(JSON.stringify({ action, input, actor: actor.id })).digest("hex");
  try {
    return await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(736205)::text`;
      const admin = await tx.adminUser.findUnique({ where: { id: actor.id }, select: { active: true } });
      if (!admin?.active) throw new BusinessError("Votre session a expiré.", 401);
      const previous = await tx.buvetteCommand.findUnique({ where: { id: key } });
      if (previous) {
        if (previous.requestHash !== requestHash) throw new BusinessError("Cette clé a déjà servi à une autre opération. Actualisez le formulaire.", 409);
        return previous.result as T;
      }
      const result = await work(tx);
      await tx.buvetteCommand.create({ data: { id: key, action, requestHash, adminId: actor.id, result } });
      await audit(tx, actor, action, "Buvette", String(result.id ?? key), undefined, result);
      return result;
    }, { timeout: 60000, maxWait: 20000 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new BusinessError("Ce nom ou ce solde initial existe déjà. Les données n’ont pas été modifiées.", 409);
    throw error;
  }
}

export async function createBuvetteCategory(input: unknown, actor: Actor) {
  const data = categorySchema.parse(input);
  return command(data.idempotencyKey, "BUVETTE_CATEGORIE", data, actor, async tx => {
    const category = await tx.buvetteCategory.upsert({ where: { nameKey: keyOf(data.name) }, update: {}, create: { name: data.name, nameKey: keyOf(data.name) } });
    return { id: category.id };
  });
}

export async function saveBuvetteProduct(input: unknown, actor: Actor, id?: string) {
  const data = productSchema.parse(input);
  if (id) uuidSchema.parse(id);
  return command(data.idempotencyKey, "BUVETTE_PRODUIT", { ...data, id }, actor, async tx => {
    if (!await tx.buvetteCategory.findUnique({ where: { id: data.categoryId } })) missingRecord("Catégorie");
    const before = id ? await tx.buvetteProduct.findUnique({ where: { id } }) : null;
    if (id && !before) missingRecord("Produit");
    if (before && (before.kind !== data.kind || before.unit !== data.unit) && await tx.buvetteOperationLine.count({ where: { productId: id } })) throw new BusinessError("Le type et l’unité d’un produit utilisé dans l’historique ne peuvent plus être changés. Créez un produit distinct pour une autre unité.", 409);
    const values = { name: data.name, nameKey: keyOf(data.name), categoryId: data.categoryId, kind: data.kind, description: data.description, unit: data.unit,
      salePrice: data.kind === "RETAIL" ? money(data.salePrice!) : null, lowStockThreshold: money(data.lowStockThreshold), active: data.active };
    const row = id ? await tx.buvetteProduct.update({ where: { id }, data: values }) : await tx.buvetteProduct.create({ data: values });
    if (before) await audit(tx, actor, "BUVETTE_MODIFICATION_PRODUIT", "BuvetteProduct", row.id, { name: before.name, salePrice: before.salePrice?.toFixed(3) ?? null, active: before.active }, { name: row.name, salePrice: row.salePrice?.toFixed(3) ?? null, active: row.active });
    return { id: row.id };
  });
}

export async function saveCopyRates(input: unknown, actor: Actor) {
  const data = copyRatesSchema.parse(input);
  return command(data.idempotencyKey, "BUVETTE_TARIFS_PHOTOCOPIES", data, actor, async tx => {
    const before = await tx.buvetteCopyRate.findMany();
    for (const [kind, value] of [["BLACK_WHITE", data.blackWhite], ["COLOR", data.color]] as const) await tx.buvetteCopyRate.upsert({ where: { kind }, create: { kind, price: money(value) }, update: { price: money(value) } });
    await audit(tx, actor, "BUVETTE_MODIFICATION_TARIFS", "BuvetteCopyRate", "rates", { rates: before.map(rate => ({ kind: rate.kind, price: rate.price.toFixed(3) })) }, { blackWhite: data.blackWhite, color: data.color });
    return { id: "rates" };
  });
}

async function insertOperation(tx: Transaction, data: BuvetteOperationInput, actor: Actor, correcting = false) {
  const lines: Prisma.BuvetteOperationLineUncheckedCreateWithoutOperationInput[] = [];
  for (const item of data.lines) {
    const quantity = money(item.quantity);
    if (data.kind === "COPY") {
      const rate = await tx.buvetteCopyRate.findUnique({ where: { kind: item.copyKind! } });
      if (!rate) throw new BusinessError("Configurez les tarifs des photocopies avant d’enregistrer une opération.", 409);
      const price = item.unitPrice ? money(item.unitPrice) : rate.price;
      lines.push({ id: randomUUID(), productName: item.copyKind === "COLOR" ? "Photocopie couleur" : "Photocopie noir et blanc", copyKind: item.copyKind,
        quantity, unitPrice: price, amount: boundedAmount(price.mul(quantity)) });
      continue;
    }
    const product = await tx.buvetteProduct.findUnique({ where: { id: item.productId! } });
    if (!product) missingRecord("Produit");
    if (!product.active && !correcting && !["LOSS", "CONSUMPTION"].includes(data.kind)) throw new BusinessError(`Le produit « ${product.name} » est inactif. Réactivez-le avant cette opération.`, 409);
    if (data.kind === "SALE" && product.kind !== "RETAIL") throw new BusinessError("Un consommable ne peut jamais être vendu.", 409);
    if (data.kind === "CONSUMPTION" && product.kind !== "CONSUMABLE") throw new BusinessError("La consommation est réservée aux produits non destinés à la vente.", 409);
    const inbound = data.kind === "PURCHASE" || data.kind === "INITIAL_STOCK";
    const amount = inbound ? money(item.totalCost!) : data.kind === "SALE" ? boundedAmount(quantity.mul(item.unitPrice ? money(item.unitPrice) : product.salePrice!)) : new D(0);
    const price = inbound ? amount.div(quantity).toDecimalPlaces(9) : data.kind === "SALE" ? (item.unitPrice ? money(item.unitPrice) : product.salePrice!) : new D(0);
    if (item.newSalePrice && (!inbound || product.kind !== "RETAIL")) throw new BusinessError("Le nouveau prix de vente concerne uniquement un achat de marchandises.");
    lines.push({ id: randomUUID(), productId: product.id, productName: product.name, productKind: product.kind, quantity, unitPrice: price, amount, newSalePrice: item.newSalePrice ? money(item.newSalePrice) : null });
    if (item.newSalePrice) await tx.buvetteProduct.update({ where: { id: product.id }, data: { salePrice: money(item.newSalePrice) } });
  }
  const amount = boundedAmount(lines.length ? lines.reduce((sum, line) => sum.plus(String(line.amount)), new D(0)) : money(data.amount!));
  const cashAmount = ["SALE", "COPY", "OPENING_CASH", "CASH_IN"].includes(data.kind) ? amount : ["PURCHASE", "CASH_OUT", "EXPENSE"].includes(data.kind) ? amount.negated() : new D(0);
  const operation = await tx.buvetteOperation.create({ data: { kind: data.kind, occurredAt: new Date(data.occurredAt), supplier: data.supplier, reason: data.reason, notes: data.notes, amount, cashAmount, recordedById: actor.id, lines: { create: lines } } });
  if (["PURCHASE", "SALE", "COPY", "OPENING_CASH", "CASH_IN", "CASH_OUT", "EXPENSE"].includes(data.kind)) await tx.buvetteCashMovement.create({ data: { operationId: operation.id, occurredAt: operation.occurredAt, amount: cashAmount, description: `${operationLabels[data.kind]}${data.reason ? ` · ${data.reason}` : ""}`, adminId: actor.id } });
  return operation;
}

/** Append only changed FIFO revisions; prior allocations remain readable forever. */
async function synchronizeStock(tx: Transaction, actor: Actor, cause: { operationId: string; reason: string }) {
  const operations = await tx.buvetteOperation.findMany({ include: operationRelations });
  const { lots, projections } = replayBuvette(operations.map(ledgerOperation));
  const existingLots = await tx.buvetteStockLot.findMany();
  const currentLots = new Map(lots.map(lot => [lot.id, lot]));
  for (const lot of existingLots) if (!currentLots.has(lot.id) && (!lot.remainingQuantity.isZero() || !lot.remainingCost.isZero())) await tx.buvetteStockLot.update({ where: { id: lot.id }, data: { remainingQuantity: 0, remainingCost: 0 } });
  const existing = new Map(existingLots.map(lot => [lot.id, lot]));
  for (const lot of lots) {
    const { acquiredAt, ...values } = lot;
    const before = existing.get(lot.id);
    if (before) { if (!before.remainingQuantity.eq(lot.remainingQuantity) || !before.remainingCost.eq(lot.remainingCost)) await tx.buvetteStockLot.update({ where: { id: lot.id }, data: { remainingQuantity: lot.remainingQuantity, remainingCost: lot.remainingCost } }); }
    else await tx.buvetteStockLot.create({ data: { ...values, acquiredAt: new Date(acquiredAt) } });
  }
  const author = await tx.adminUser.findUniqueOrThrow({ where: { id: actor.id }, select: { displayName: true } });
  for (const operation of operations) {
    const projection = projections.get(operation.id);
    const old = operation.revisions[0] ? storedProjection(operation.revisions[0].payload) : undefined;
    const previous = old ? { cogs: old.cogs, retailLoss: old.retailLoss, consumableLoss: old.consumableLoss, consumptionCost: old.consumptionCost, movements: old.movements } : undefined;
    if (!projection || (previous && stableJson(previous) === stableJson(projection))) continue;
    const version = operation.version + 1;
    const payload = { ...projection, cause: { ...cause, adminId: actor.id, adminName: author.displayName } };
    const revision = await tx.buvetteOperationRevision.create({ data: { operationId: operation.id, version, payload: payload as unknown as Prisma.InputJsonObject } });
    if (projection.movements.length) await tx.buvetteStockMovement.createMany({ data: projection.movements.map(movement => ({ ...movement, revisionId: revision.id })) });
    await tx.buvetteOperation.update({ where: { id: operation.id }, data: { version } });
  }
}

export async function createBuvetteOperation(input: unknown, actor: Actor) {
  const data = operationSchema.parse(input);
  return command(data.idempotencyKey, "BUVETTE_OPERATION", data, actor, async tx => {
    const operation = await insertOperation(tx, data, actor);
    await synchronizeStock(tx, actor, { operationId: operation.id, reason: `Enregistrement · ${operationLabels[data.kind]}` });
    return { id: operation.id };
  });
}

export async function correctBuvetteOperation(id: string, input: unknown, actor: Actor) {
  uuidSchema.parse(id);
  const data = correctionSchema.parse(input);
  return command(data.idempotencyKey, "BUVETTE_CORRECTION", { id, ...data }, actor, async tx => {
    const original = await tx.buvetteOperation.findUnique({ where: { id } });
    if (!original) missingRecord("Opération");
    if (original.voidedAt) throw new BusinessError("Cette opération est déjà annulée ou remplacée. Consultez son historique.", 409);
    const replacement = data.replacement ? operationSchema.parse({ ...data.replacement, idempotencyKey: data.idempotencyKey, confirmed: true }) : null;
    if (replacement && replacement.kind !== original.kind) throw new BusinessError("La correction doit conserver le type de l’opération.");
    await tx.buvetteOperation.update({ where: { id }, data: { voidedAt: new Date(), voidReason: data.reason, voidedById: actor.id } });
    const next = replacement ? await insertOperation(tx, replacement, actor, true) : null;
    const correction = await tx.buvetteCorrection.create({ data: { originalId: id, replacementId: next?.id, reason: data.reason, adminId: actor.id } });
    if (["PURCHASE", "SALE", "COPY", "OPENING_CASH", "CASH_IN", "CASH_OUT", "EXPENSE"].includes(original.kind)) await tx.buvetteCashMovement.create({ data: { correctionId: correction.id, occurredAt: original.occurredAt, amount: original.cashAmount.negated(), description: `Annulation · ${operationLabels[original.kind]} · ${data.reason}`, adminId: actor.id } });
    await synchronizeStock(tx, actor, { operationId: id, reason: data.reason });
    await audit(tx, actor, "BUVETTE_ANNULATION", "BuvetteOperation", id, { amount: original.amount.toFixed(3), kind: original.kind }, { correctionId: correction.id, replacementId: next?.id ?? null, reason: data.reason });
    return { id: correction.id, replacementId: next?.id ?? null };
  });
}

export function storedProjection(value: Prisma.JsonValue | undefined): OperationProjection {
  return value as unknown as OperationProjection;
}
