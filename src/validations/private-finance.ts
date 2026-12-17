import { z } from "@/validations/locale";
import { dateOnlySchema, priceSchema, uuidSchema } from "@/validations/management";
import { tunisDate } from "@/lib/dates";

const text = (max: number) => z.string().trim().min(1, "Ce champ est obligatoire.").max(max);
const optionalText = (max: number) => z.string().trim().max(max).nullish().transform(v => v || null);
export const financeMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mois invalide.").refine(v => Number(v.slice(0, 4)) >= 1900 && Number(v.slice(0, 4)) <= 2200, "Année hors limites (1900–2200).");
const optionalMonth = financeMonthSchema.nullish().transform(v => v || null);
export const financeDateSchema = dateOnlySchema.refine(v => v >= "1900-01-01" && v <= "2200-12-31", "Date hors limites (1900–2200).");
const actualDate = financeDateSchema.refine(v => v <= tunisDate().format("YYYY-MM-DD"), "Une opération réalisée ne peut pas être datée dans le futur.");
const positive = priceSchema.refine(v => /[1-9]/.test(v), "Le montant doit être strictement positif.");
const key = uuidSchema;
const correction = { changeReason: text(1000).optional(), confirmed: z.boolean().default(false) };

export const financeEntrySchema = z.object({
  kind: z.enum(["INCOME", "EXPENSE", "SALARY_PAYMENT", "CONTRIBUTION", "DEBT"]),
  activity: z.enum(["CENTRE", "HOUSING", "AGRICULTURE"]).nullish().transform(v => v || null),
  amount: positive, effectiveDate: actualDate, reason: text(300), notes: optionalText(2000), personName: optionalText(150),
  concernedMonth: optionalMonth, salaryMonth: optionalMonth, contributorId: uuidSchema.nullish().transform(v => v || null),
  acknowledged: z.boolean().default(false), idempotencyKey: key, ...correction,
}).strict().superRefine((v, ctx) => {
  const issue = (message: string, path: string) => ctx.addIssue({ code: "custom", message, path: [path] });
  if (["INCOME", "EXPENSE"].includes(v.kind) && !v.activity) issue("Choisissez une activité.", "activity");
  if (v.kind === "INCOME" && v.activity === "CENTRE") issue("Les revenus du centre proviennent uniquement des encaissements existants.", "activity");
  if (v.kind === "INCOME" && v.activity === "HOUSING" && !v.personName) issue("Saisissez le nom de la personne logée.", "personName");
  if (v.kind === "SALARY_PAYMENT" && (!v.salaryMonth || v.activity)) issue("Indiquez le mois du salaire, sans autre activité.", "salaryMonth");
  if (v.kind !== "SALARY_PAYMENT" && v.salaryMonth) issue("Le mois salarial est réservé aux paiements de salaire.", "salaryMonth");
  if (v.kind === "CONTRIBUTION" && (!v.contributorId || v.activity)) issue("Choisissez un contributeur, sans activité commerciale.", "contributorId");
  if (v.kind !== "CONTRIBUTION" && v.contributorId) issue("Le contributeur est réservé aux apports personnels.", "contributorId");
  if (["DEBT", "CONTRIBUTION"].includes(v.kind) && !v.acknowledged) issue("Confirmez l’absence de double comptabilisation.", "acknowledged");
});
export const financeVoidSchema = z.object({ idempotencyKey: key, reason: text(1000), confirmed: z.literal(true, "Confirmez cette annulation.") }).strict();
export const financeContributorSchema = z.object({ idempotencyKey: key, name: text(150), notes: optionalText(2000), active: z.boolean().default(true), expectedUpdatedAt: z.string().optional(), ...correction }).strict();
export const financeSalaryRuleSchema = z.object({ idempotencyKey: key, effectiveMonth: financeMonthSchema, amount: priceSchema, notes: optionalText(2000), expectedUpdatedAt: z.string().nullish(), reason: text(1000), confirmed: z.literal(true) }).strict();
export const financeSalaryOverrideSchema = z.object({ idempotencyKey: key, month: financeMonthSchema, amount: priceSchema.nullable(), notes: optionalText(2000), expectedUpdatedAt: z.string().nullish(), reason: text(1000), confirmed: z.literal(true) }).strict();
export const financeDebtConfigSchema = z.object({ idempotencyKey: key, action: z.enum(["INITIALIZE", "CORRECT", "REDEFINE"]), initialAmount: priceSchema, previousId: uuidSchema.nullable(), reason: text(1000), notes: optionalText(2000), confirmed: z.literal(true) }).strict();
export const financeDebtDecisionSchema = z.object({ idempotencyKey: key, referenceId: uuidSchema, family: z.enum(["RECEIPT", "BUVETTE", "ENTRY"]), rootId: uuidSchema, currentId: uuidSchema, expectedAmount: z.string().regex(/^-?\d{1,36}\.\d{3}$/, "Montant attendu invalide."), previousDecisionId: uuidSchema.nullable(), included: z.boolean(), reason: text(1000), confirmed: z.literal(true) }).strict();
export const financeFiltersSchema = z.object({ mode: z.enum(["global", "period"]).optional(), from: financeDateSchema.optional(), to: financeDateSchema.optional(), year: z.coerce.number().int().min(1900).max(2200).optional() }).strict().refine(v => !v.from || !v.to || v.from <= v.to, "La fin doit suivre le début.");
