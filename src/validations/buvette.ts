import { z } from "@/validations/locale";
import { priceSchema, uuidSchema, dateOnlySchema } from "@/validations/management";
import { money } from "@/lib/money";
import { operationKinds, lossReasons } from "@/types/buvette";

const text = (max: number) => z.string().trim().max(max).nullish().transform(value => value || null);
const positive = priceSchema.refine(value => money(value).gt(0), "Saisissez un montant ou une quantité supérieur à zéro.");
const quantity = positive.refine(value => money(value).lte("99999999.999"), "La quantité est trop grande.");
const command = { idempotencyKey: uuidSchema };
export const categorySchema = z.strictObject({ ...command, name: z.string().trim().min(1).max(100) });
export const productSchema = z.strictObject({ ...command, name: z.string().trim().min(1).max(150), categoryId: uuidSchema,
  kind: z.enum(["RETAIL", "CONSUMABLE"]), description: text(2000), unit: z.string().trim().min(1).max(40).default("pièce"),
  salePrice: positive.nullish().transform(value => value ?? null), lowStockThreshold: priceSchema.default("0"), active: z.boolean().default(true),
}).refine(value => value.kind !== "RETAIL" || value.salePrice !== null, { message: "Renseignez le prix de vente du produit.", path: ["salePrice"] });
export const copyRatesSchema = z.strictObject({ ...command, blackWhite: positive, color: positive });
const lineSchema = z.strictObject({ productId: uuidSchema.optional(), copyKind: z.enum(["BLACK_WHITE", "COLOR"]).optional(), quantity,
  totalCost: priceSchema.optional(), unitPrice: positive.optional(), newSalePrice: positive.optional() });
export const operationSchema = z.strictObject({ ...command, kind: z.enum(operationKinds), occurredAt: z.iso.datetime({ offset: true }).refine(value => new Date(value).getTime() <= Date.now(), "La date de l’opération ne peut pas être future."),
  supplier: text(200), notes: text(2000), reason: text(2000), amount: priceSchema.optional(), lines: z.array(lineSchema).max(100).default([]), confirmed: z.literal(true, { error: "Confirmez l’opération." }),
}).superRefine((value, context) => {
  const stock = ["INITIAL_STOCK", "PURCHASE", "SALE", "CONSUMPTION", "LOSS"].includes(value.kind);
  if ((stock || value.kind === "COPY") && !value.lines.length) context.addIssue({ code: "custom", message: "Ajoutez au moins une ligne.", path: ["lines"] });
  if (!stock && value.kind !== "COPY" && (value.amount === undefined || (value.kind !== "OPENING_CASH" && !money(value.amount).gt(0)))) context.addIssue({ code: "custom", message: "Renseignez le montant de caisse.", path: ["amount"] });
  if (!stock && value.kind !== "COPY" && value.lines.length) context.addIssue({ code: "custom", message: "Cette opération ne contient pas de produit." });
  if (["LOSS", "CASH_IN", "CASH_OUT", "EXPENSE"].includes(value.kind) && (!value.reason || value.reason.length < 3)) context.addIssue({ code: "custom", message: "Un motif est obligatoire.", path: ["reason"] });
  if (value.kind === "LOSS" && (!value.reason || !Object.hasOwn(lossReasons, value.reason))) context.addIssue({ code: "custom", message: "Choisissez un motif de perte dans la liste.", path: ["reason"] });
  const keys = new Set<string>();
  for (const [index, line] of value.lines.entries()) {
    const key = value.kind === "COPY" ? line.copyKind : line.productId;
    if (!key || keys.has(key) || (stock && line.copyKind) || (value.kind === "COPY" && line.productId)) context.addIssue({ code: "custom", message: "Choisissez des produits ou types de photocopies distincts.", path: ["lines", index] });
    if (key) keys.add(key);
    if (["INITIAL_STOCK", "PURCHASE"].includes(value.kind) && line.totalCost === undefined) context.addIssue({ code: "custom", message: "Renseignez le coût total de la ligne.", path: ["lines", index, "totalCost"] });
    if (value.kind === "COPY" && (!money(line.quantity).isInteger() || money(line.quantity).gt(1000000))) context.addIssue({ code: "custom", message: "Le nombre de pages doit être un entier positif (maximum 1 000 000).", path: ["lines", index, "quantity"] });
  }
});
export const correctionSchema = z.strictObject({ ...command, reason: z.string().trim().min(3, "Précisez le motif de la correction.").max(2000), confirmed: z.literal(true), replacement: z.record(z.string(), z.unknown()).optional() });
export const buvetteFiltersSchema = z.object({ from: dateOnlySchema.optional(), to: dateOnlySchema.optional(), kind: z.enum(operationKinds).optional(), state: z.enum(["ACTIVE", "VOIDED"]).optional(), productId: uuidSchema.optional(), userId: uuidSchema.optional(), reason: z.string().max(200).optional(), q: z.string().max(150).optional(), page: z.coerce.number().int().min(1).max(100000).default(1), cashPage: z.coerce.number().int().min(1).max(100000).default(1) }).refine(value => !value.from || !value.to || value.from <= value.to, "La fin de période doit suivre son début.");
export type BuvetteOperationInput = z.infer<typeof operationSchema>;
