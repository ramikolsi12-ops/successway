import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { tunisDate } from "@/lib/dates";
import { atTunis, addDays } from "@/lib/scheduling";
import { emptyProjection } from "@/lib/buvette-ledger";
import { buvetteFiltersSchema } from "@/validations/buvette";
import { uuidSchema } from "@/validations/management";
import { ledgerOperation, operationRelations, storedProjection } from "@/services/buvette";
import { missingRecord } from "@/services/management-shared";
import type { BuvetteOverview, BuvetteProductRow, BuvetteStatistics, OperationRow } from "@/types/buvette";

const D = Prisma.Decimal.clone({ precision: 48 });
const details = { ...operationRelations, recordedBy: { select: { displayName: true } }, correction: { include: { admin: { select: { displayName: true } } } } };
type Operation = Prisma.BuvetteOperationGetPayload<{ include: typeof details }>;
const operationRow = (row: Operation): OperationRow => ({ ...ledgerOperation(row), recordedById: row.recordedById, recordedByName: row.recordedBy.displayName, supplier: row.supplier, reason: row.reason, notes: row.notes, voidReason: row.voidReason,
  projection: row.revisions[0] ? storedProjection(row.revisions[0].payload) : emptyProjection(),
  correction: row.correction ? { reason: row.correction.reason, adminName: row.correction.admin.displayName, replacementId: row.correction.replacementId, createdAt: row.correction.createdAt.toISOString() } : null,
  revisions: row.revisions.map(revision => ({ version: revision.version, createdAt: revision.createdAt.toISOString(), payload: storedProjection(revision.payload) })) });

export async function getBuvetteOperation(id: string) {
  uuidSchema.parse(id);
  const operation = await db.buvetteOperation.findUnique({ where: { id }, include: { ...details, revisions: { orderBy: { version: "desc" } } } });
  if (!operation) missingRecord("Opération");
  return operationRow(operation);
}

export function buvetteStatistics(rows: Pick<OperationRow, "kind" | "amount" | "projection" | "lines">[], openingBalance = "0.000", closingBalance = "0.000"): BuvetteStatistics {
  const sum = (select: (row: Pick<OperationRow, "kind" | "amount" | "projection" | "lines">) => string) => rows.reduce((total, row) => total.plus(select(row)), new D(0));
  const sales = sum(row => row.kind === "SALE" ? row.amount : "0");
  const copies = sum(row => row.kind === "COPY" ? row.amount : "0");
  const cogs = sum(row => row.projection.cogs), retailLoss = sum(row => row.projection.retailLoss), consumableLoss = sum(row => row.projection.consumableLoss);
  const consumables = rows.filter(row => row.kind === "PURCHASE").flatMap(row => row.lines).filter(line => line.productKind === "CONSUMABLE").reduce((total, line) => total.plus(line.amount), new D(0));
  const expenses = sum(row => row.kind === "EXPENSE" ? row.amount : "0");
  const copyType = (kind: string) => rows.filter(row => row.kind === "COPY").flatMap(row => row.lines).filter(line => line.copyKind === kind).reduce((total, line) => total.plus(line.amount), new D(0)).toFixed(3);
  const revenue = sales.plus(copies), gross = revenue.minus(cogs);
  return { purchases: sum(row => row.kind === "PURCHASE" ? row.amount : "0").toFixed(3), sales: sales.toFixed(3), copies: copies.toFixed(3), blackWhite: copyType("BLACK_WHITE"), color: copyType("COLOR"), revenue: revenue.toFixed(3), cogs: cogs.toFixed(3), consumables: consumables.toFixed(3), expenses: expenses.toFixed(3),
    retailLoss: retailLoss.toFixed(3), consumableLoss: consumableLoss.toFixed(3), losses: retailLoss.plus(consumableLoss).toFixed(3), grossProfit: gross.toFixed(3), netProfit: gross.minus(consumables).minus(expenses).minus(retailLoss).toFixed(3), openingBalance, closingBalance };
}

export async function buvetteOverview(input: unknown = {}): Promise<BuvetteOverview> {
  const filters = buvetteFiltersSchema.parse(input);
  const from = filters.from ?? tunisDate().startOf("month").format("YYYY-MM-DD"), to = filters.to ?? tunisDate().format("YYYY-MM-DD");
  const start = atTunis(from, "00:00"), end = atTunis(addDays(to, 1), "00:00");
  return db.$transaction(async tx => {
    const [products, categories, rates, users, operations, cash] = await Promise.all([
      tx.buvetteProduct.findMany({ include: { category: true, lots: { orderBy: [{ acquiredAt: "asc" }, { id: "asc" }] } }, orderBy: { name: "asc" } }),
      tx.buvetteCategory.findMany({ orderBy: { name: "asc" } }), tx.buvetteCopyRate.findMany(), tx.adminUser.findMany({ select: { id: true, displayName: true }, orderBy: { displayName: "asc" } }),
      tx.buvetteOperation.findMany({ include: details, orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }, { id: "asc" }] }),
      tx.buvetteCashMovement.findMany({ include: { admin: { select: { displayName: true } } }, orderBy: [{ occurredAt: "asc" }, { sequence: "asc" }] }),
    ]);
    const productRows: BuvetteProductRow[] = products.map(product => {
      const quantity = product.lots.reduce((sum, lot) => sum.plus(lot.remainingQuantity), new D(0)), value = product.lots.reduce((sum, lot) => sum.plus(lot.remainingCost), new D(0));
      return { id: product.id, name: product.name, kind: product.kind, description: product.description, unit: product.unit, salePrice: product.salePrice?.toFixed(3) ?? null, lowStockThreshold: product.lowStockThreshold.toFixed(3), active: product.active, categoryId: product.categoryId, categoryName: product.category.name,
        quantity: quantity.toFixed(3), value: value.toFixed(3), averageCost: quantity.gt(0) ? value.div(quantity).toFixed(3) : "0.000", status: !product.active ? "INACTIVE" : quantity.isZero() ? "EMPTY" : quantity.lte(product.lowStockThreshold) ? "LOW" : "AVAILABLE",
        lots: product.lots.map(lot => ({ id: lot.id, lineId: lot.lineId, productId: lot.productId, acquiredAt: lot.acquiredAt.toISOString(), initialQuantity: lot.initialQuantity.toFixed(3), initialCost: lot.initialCost.toFixed(3), remainingQuantity: lot.remainingQuantity.toFixed(3), remainingCost: lot.remainingCost.toFixed(3) })) };
    });
    const allRows = operations.map(operationRow), active = allRows.filter(row => !row.voidedAt);
    const inPeriod = (date: string | Date) => new Date(date) >= start && new Date(date) < end;
    const selected = active.filter(row => inPeriod(row.occurredAt));
    let balance = new D(0), opening = new D(0), closing = new D(0);
    const cashRows = cash.map(row => {
      balance = balance.plus(row.amount);
      if (row.occurredAt < start) opening = opening.plus(row.amount);
      if (row.occurredAt < end) closing = closing.plus(row.amount);
      return { id: row.id, occurredAt: row.occurredAt.toISOString(), createdAt: row.createdAt.toISOString(), description: row.description, amount: row.amount.toFixed(3), balance: balance.toFixed(3), adminId: row.adminId, adminName: row.admin.displayName, operationId: row.operationId, correctionId: row.correctionId };
    }).filter(row => inPeriod(row.occurredAt) && (!filters.userId || row.adminId === filters.userId)).reverse();
    const q = filters.q?.trim().toLocaleLowerCase("fr") ?? "";
    const history = allRows.filter(row => inPeriod(row.occurredAt) && (!filters.kind || row.kind === filters.kind) && (!filters.state || (filters.state === "VOIDED" ? Boolean(row.voidedAt) : !row.voidedAt)) && (!filters.productId || row.lines.some(line => line.productId === filters.productId)) && (!filters.userId || row.recordedById === filters.userId) && (!filters.reason || row.reason === filters.reason) && (!q || `${row.supplier ?? ""} ${row.notes ?? ""} ${row.reason ?? ""} ${row.voidReason ?? ""} ${row.lines.map(line => line.productName).join(" ")}`.toLocaleLowerCase("fr").includes(q)));
    const daily = new Map<string, OperationRow[]>(), monthly = new Map<string, OperationRow[]>();
    for (const row of selected) {
      const date = tunisDate(row.occurredAt).format("YYYY-MM-DD"), month = date.slice(0, 7);
      if (!daily.has(date)) daily.set(date, []);
      if (!monthly.has(month)) monthly.set(month, []);
      daily.get(date)!.push(row); monthly.get(month)!.push(row);
    }
    const best = new Map<string, { name: string; quantity: Prisma.Decimal; revenue: Prisma.Decimal }>();
    for (const row of selected.filter(row => row.kind === "SALE")) for (const line of row.lines) {
      const value = best.get(line.productId!) ?? { name: products.find(product => product.id === line.productId)?.name ?? line.productName, quantity: new D(0), revenue: new D(0) };
      value.quantity = value.quantity.plus(line.quantity); value.revenue = value.revenue.plus(line.amount); best.set(line.productId!, value);
    }
    return { from, to, currentCash: balance.toFixed(3), retailStock: productRows.filter(product => product.kind === "RETAIL").reduce((sum, product) => sum.plus(product.value), new D(0)).toFixed(3), consumableStock: productRows.filter(product => product.kind === "CONSUMABLE").reduce((sum, product) => sum.plus(product.value), new D(0)).toFixed(3),
      available: productRows.filter(product => product.status === "AVAILABLE").length, low: productRows.filter(product => product.status === "LOW").length, empty: productRows.filter(product => product.status === "EMPTY").length,
      hasOpeningCash: active.some(row => row.kind === "OPENING_CASH"), products: productRows, categories: categories.map(row => ({ id: row.id, name: row.name })), rates: rates.map(row => ({ kind: row.kind, price: row.price.toFixed(3) })), users: users.map(row => ({ id: row.id, name: row.displayName })),
      statistics: buvetteStatistics(selected, opening.toFixed(3), closing.toFixed(3)), history: { items: history.slice((filters.page - 1) * 20, filters.page * 20), total: history.length, page: filters.page }, cash: { items: cashRows.slice((filters.cashPage - 1) * 20, filters.cashPage * 20), total: cashRows.length, page: filters.cashPage },
      charts: { daily: [...daily].sort(([a], [b]) => a.localeCompare(b)).map(([date, rows]) => { const value = buvetteStatistics(rows, "0", "0"); return { date, sales: value.sales, copies: value.copies, losses: value.losses }; }), monthly: [...monthly].sort(([a], [b]) => a.localeCompare(b)).map(([month, rows]) => { const value = buvetteStatistics(rows, "0", "0"); return { month, revenue: value.revenue, netProfit: value.netProfit }; }), bestProducts: [...best.values()].sort((a, b) => b.quantity.cmp(a.quantity) || b.revenue.cmp(a.revenue)).slice(0, 10).map(value => ({ name: value.name, quantity: value.quantity.toFixed(3), revenue: value.revenue.toFixed(3) })) } };
  }, { isolationLevel: "RepeatableRead", timeout: 60000 });
}
