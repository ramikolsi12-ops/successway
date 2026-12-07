import { describe, expect, it } from "vitest";
import { replayBuvette, stableJson } from "@/lib/buvette-ledger";
import { operationSchema, correctionSchema } from "@/validations/buvette";
import type { LedgerOperation, OperationKind, ProductKind } from "@/types/buvette";
let serial = 0;
function op(kind: OperationKind, quantity = "0", amount = "0.000", date = "2026-01-01T08:00:00.000Z", product = "brownie", productKind: ProductKind = "RETAIL"): LedgerOperation {
  const id = String(++serial);
  return { id, kind, occurredAt: date, createdAt: `2026-02-01T08:00:${id.padStart(2, "0")}.000Z`, amount, cashAmount: "0.000", voidedAt: null,
    lines: quantity === "0" ? [] : [{ id: `line-${id}`, productId: product, productName: product, productKind, copyKind: null, quantity, amount, unitPrice: "1.000", newSalePrice: null }] };
}
describe("Registre FIFO de la buvette", () => {
  it("reproduit l’achat50/40DT et la vente20 avec coût16 et stock24", () => {
    const purchase = op("PURCHASE", "50", "40.000"), sale = op("SALE", "20", "20.000", "2026-01-02T08:00:00.000Z");
    const result = replayBuvette([sale, purchase]);
    expect(result.lots[0]).toMatchObject({ remainingQuantity: "30.000", remainingCost: "24.000" });
    expect(result.projections.get(sale.id)?.cogs).toBe("16.000");
    const loss = op("LOSS", "3", "0.000", "2026-01-03T08:00:00.000Z");
    const after = replayBuvette([purchase, sale, loss]);
    expect(after.lots[0]).toMatchObject({ remainingQuantity: "27.000", remainingCost: "21.600" });
    expect(after.projections.get(loss.id)?.retailLoss).toBe("2.400");
  });
  it("consomme les lots les plus anciens même si leurs prix diffèrent", () => {
    const a = op("INITIAL_STOCK", "2", "1.000"), b = op("PURCHASE", "3", "3.000", "2026-01-02T08:00:00.000Z"), sale = op("SALE", "4", "8.000", "2026-01-03T08:00:00.000Z");
    const result = replayBuvette([b, sale, a]);
    expect(result.projections.get(sale.id)?.cogs).toBe("3.000");
    expect(result.lots.map(lot => lot.remainingCost)).toEqual(["0.000", "1.000"]);
  });
  it("conserve chaque millime pour un coût non divisible par la quantité", () => {
    const purchase = op("PURCHASE", "3", "1.000"), sales = [2, 3, 4].map(day => op("SALE", "1", "1.000", `2026-01-0${day}T08:00:00.000Z`));
    const result = replayBuvette([purchase, ...sales]);
    expect(sales.map(sale => result.projections.get(sale.id)?.cogs)).toEqual(["0.333", "0.334", "0.333"]);
    expect(result.lots[0].remainingCost).toBe("0.000");
  });
  it("refuse une vente, perte ou consommation excédentaire, y compris antidatée", () => {
    for (const kind of ["SALE", "LOSS", "CONSUMPTION"] as const) expect(() => replayBuvette([op("PURCHASE", "1", "1.000"), op(kind, "2", "0.000", "2026-01-02T08:00:00.000Z")])).toThrow("Stock insuffisant");
    expect(() => replayBuvette([op("PURCHASE", "2", "1.000", "2026-01-02T08:00:00.000Z"), op("SALE", "1", "1.000")])).toThrow("Stock insuffisant");
  });
  it("ne crée pas de stock négatif après l’annulation d’un achat consommé", () => {
    expect(() => replayBuvette([{ ...op("PURCHASE", "2", "1.000"), voidedAt: "2026-02-01T00:00:00.000Z" }, op("SALE", "1", "1.000", "2026-01-02T08:00:00.000Z")])).toThrow("Stock insuffisant");
  });
  it("recalcule une vente annulée sans supprimer sa pièce originale", () => {
    const purchase = op("PURCHASE", "3", "2.000"), sale = { ...op("SALE", "2", "2.000", "2026-01-02T08:00:00.000Z"), voidedAt: "2026-01-03T08:00:00.000Z" };
    const before = JSON.stringify([purchase, sale]);
    expect(replayBuvette([purchase, sale]).lots[0].remainingQuantity).toBe("3.000");
    expect(JSON.stringify([purchase, sale])).toBe(before);
  });
  it("distingue consommation, pertes de consommables et pertes de marchandises", () => {
    const purchase = op("PURCHASE", "10", "5.000", undefined, "papier", "CONSUMABLE"), usage = op("CONSUMPTION", "2", "0.000", "2026-01-02T08:00:00.000Z", "papier", "CONSUMABLE"), loss = op("LOSS", "1", "0.000", "2026-01-03T08:00:00.000Z", "papier", "CONSUMABLE");
    const result = replayBuvette([purchase, usage, loss]);
    expect(result.projections.get(usage.id)?.consumptionCost).toBe("1.000");
    expect(result.projections.get(loss.id)).toMatchObject({ retailLoss: "0.000", consumableLoss: "0.500" });
  });
  it("refuse deux reprises de stock ou deux soldes initiaux de caisse", () => {
    expect(() => replayBuvette([op("INITIAL_STOCK", "1", "1.000"), op("INITIAL_STOCK", "1", "1.000")])).toThrow("unique");
    expect(() => replayBuvette([op("OPENING_CASH"), op("OPENING_CASH")])).toThrow("déjà enregistré");
  });
  it("compare les projections sans dépendre de l’ordre des clés JSONB", () => {
    expect(stableJson({ b: [{ z: 1, a: 2 }], a: 0 })).toBe(stableJson({ a: 0, b: [{ a: 2, z: 1 }] }));
  });
});
describe("Validation des commandes de buvette", () => {
  const base = { idempotencyKey: "12345678-1234-4234-8234-123456789abc", occurredAt: "2026-01-01T10:00:00+01:00", confirmed: true };
  it("exige une confirmation et un motif pour les sorties manuelles", () => {
    expect(operationSchema.safeParse({ ...base, kind: "EXPENSE", amount: "5.000" }).success).toBe(false);
    expect(operationSchema.safeParse({ ...base, kind: "CASH_OUT", amount: "5.000", reason: "Retrait du responsable" }).success).toBe(true);
    expect(operationSchema.safeParse({ ...base, kind: "SALE", confirmed: false }).success).toBe(false);
  });
  it("refuse les pages fractionnaires, doublons de lignes et dates futures", () => {
    expect(operationSchema.safeParse({ ...base, kind: "COPY", lines: [{ copyKind: "COLOR", quantity: "1.5" }] }).success).toBe(false);
    expect(operationSchema.safeParse({ ...base, kind: "COPY", lines: [{ copyKind: "COLOR", quantity: "1" }, { copyKind: "COLOR", quantity: "2" }] }).success).toBe(false);
    expect(operationSchema.safeParse({ ...base, kind: "OPENING_CASH", amount: "100", occurredAt: "2099-01-01T00:00:00Z" }).success).toBe(false);
  });
  it("accepte un solde initial nul et demande un motif d’annulation", () => {
    expect(operationSchema.safeParse({ ...base, kind: "OPENING_CASH", amount: "0" }).success).toBe(true);
    expect(correctionSchema.safeParse({ idempotencyKey: base.idempotencyKey, confirmed: true, reason: "" }).success).toBe(false);
  });
});
