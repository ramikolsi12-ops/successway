import { Prisma } from "@/generated/prisma/client";
import { BusinessError } from "@/lib/business-error";
import type { LedgerOperation, LotState, OperationProjection, StockAllocation } from "@/types/buvette";

const D = Prisma.Decimal.clone({ precision: 48 });
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${stableJson(child)}`).join(",")}}`;
  return JSON.stringify(value);
}
export const emptyProjection = (): OperationProjection => ({ cogs: "0.000", retailLoss: "0.000", consumableLoss: "0.000", consumptionCost: "0.000", movements: [] });
export function boundedAmount(value: Prisma.Decimal): Prisma.Decimal {
  if (!value.isFinite() || value.abs().gt("99999999999.999")) throw new BusinessError("Le montant total dépasse la limite autorisée.");
  return value.toDecimalPlaces(3, D.ROUND_HALF_UP);
}

/** Replay effective documents in business-time order; never rewrite their prices or quantities. */
export function replayBuvette(operations: LedgerOperation[]) {
  const lots: LotState[] = [], projections = new Map<string, OperationProjection>();
  const openingProducts = new Set<string>(), suppliedProducts = new Set<string>();
  const queues = new Map<string, { lots: LotState[]; head: number }>();
  let openingCash = false;
  const inbound = (operation: LedgerOperation) => ["INITIAL_STOCK", "PURCHASE", "OPENING_CASH"].includes(operation.kind) ? 0 : 1;
  const sorted = operations.filter(operation => !operation.voidedAt).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || inbound(a) - inbound(b) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  for (const operation of sorted) {
    const projection = emptyProjection();
    if (operation.kind === "OPENING_CASH") {
      if (openingCash) throw new BusinessError("Un solde initial de caisse est déjà enregistré.", 409);
      openingCash = true;
    }
    for (const line of operation.lines) {
      if (!line.productId) continue;
      const quantity = new D(line.quantity);
      if (!quantity.gt(0)) throw new BusinessError("La quantité doit être strictement positive.");
      if (operation.kind === "INITIAL_STOCK" || operation.kind === "PURCHASE") {
        if (operation.kind === "INITIAL_STOCK") {
          if (openingProducts.has(line.productId) || suppliedProducts.has(line.productId)) throw new BusinessError(`Le stock initial de ${line.productName} doit être unique et précéder ses achats.`, 409);
          openingProducts.add(line.productId);
        }
        const lot: LotState = { id: line.id, lineId: line.id, productId: line.productId, acquiredAt: operation.occurredAt, initialQuantity: quantity.toFixed(3), initialCost: line.amount, remainingQuantity: quantity.toFixed(3), remainingCost: line.amount };
        lots.push(lot); suppliedProducts.add(line.productId);
        const queue = queues.get(line.productId) ?? { lots: [], head: 0 }; queue.lots.push(lot); queues.set(line.productId, queue);
        projection.movements.push({ lotId: line.id, lineId: line.id, quantity: quantity.toFixed(3), cost: line.amount });
        continue;
      }
      if (!["SALE", "LOSS", "CONSUMPTION"].includes(operation.kind)) continue;
      let needed = quantity, lineCost = new D(0);
      const queue = queues.get(line.productId) ?? { lots: [], head: 0 };
      for (let index = queue.head; index < queue.lots.length; index++) {
        const lot = queue.lots[index];
        const remaining = new D(lot.remainingQuantity);
        if (remaining.isZero() || needed.isZero()) continue;
        const take = D.min(remaining, needed);
        // Round cumulative depletion, so fractions never create or lose a millime.
        const afterQuantity = remaining.minus(take);
        const cumulativeCost = new D(lot.initialCost).mul(new D(lot.initialQuantity).minus(afterQuantity)).div(lot.initialQuantity).toDecimalPlaces(3, D.ROUND_HALF_UP);
        const cost = cumulativeCost.minus(new D(lot.initialCost).minus(lot.remainingCost));
        lot.remainingQuantity = afterQuantity.toFixed(3);
        lot.remainingCost = new D(lot.remainingCost).minus(cost).toFixed(3);
        queue.head = afterQuantity.isZero() ? index + 1 : index;
        const movement: StockAllocation = { lotId: lot.id, lineId: line.id, quantity: take.negated().toFixed(3), cost: cost.negated().toFixed(3) };
        projection.movements.push(movement);
        needed = needed.minus(take); lineCost = lineCost.plus(cost);
      }
      if (needed.gt(0)) throw new BusinessError(`Stock insuffisant pour « ${line.productName} » le ${operation.occurredAt.slice(0, 10)}. Vérifiez la date et les achats antérieurs. Cette opération ou correction rendrait le stock incohérent.`, 409);
      const field = operation.kind === "SALE" ? "cogs" : operation.kind === "CONSUMPTION" ? "consumptionCost" : line.productKind === "RETAIL" ? "retailLoss" : "consumableLoss";
      projection[field] = new D(projection[field]).plus(lineCost).toFixed(3);
    }
    projections.set(operation.id, projection);
  }
  return { lots, projections };
}
