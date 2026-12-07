import type { OperationKind } from "@/types/buvette";
export const buvetteSections = [
  { key: "", label: "Tableau de bord" }, { key: "stock", label: "Stock" }, { key: "achats", label: "Achats" }, { key: "ventes", label: "Ventes" }, { key: "photocopies", label: "Photocopies" }, { key: "pertes", label: "Pertes et produits défectueux" }, { key: "caisse", label: "Caisse" },
] as const;
export type BuvetteSection = typeof buvetteSections[number]["key"];
export const sectionKind: Partial<Record<BuvetteSection, OperationKind>> = { achats: "PURCHASE", ventes: "SALE", photocopies: "COPY", pertes: "LOSS" };
export const quantityLabel = (value: string) => value.replace(/\.000$/, "").replace(/(\.\d*?)0+$/, "$1").replace(".", ",");
export const statusLabels = { AVAILABLE: "Disponible", LOW: "Stock faible", EMPTY: "Terminé", INACTIVE: "Inactif" };
export function milli(value: string) {
  const normalized = value.trim().replace(",", ".");
  if (!/^\d{1,11}(?:\.\d{1,3})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
}
export const fromMilli = (value: bigint) => `${value / 1000n}.${(value % 1000n).toString().padStart(3, "0")}`;
export function lineTotal(quantity: string, price: string) {
  const q = milli(quantity), p = milli(price);
  return q === null || p === null ? null : fromMilli((q * p + 500n) / 1000n);
}
