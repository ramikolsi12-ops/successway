import { z } from "@/validations/locale";
import { dateOnlySchema, priceSchema, uuidSchema } from "@/validations/management";
import { tunisDate } from "@/lib/dates";
import { money } from "@/lib/money";

export const openingBalanceSchema = z.strictObject({
  amount: priceSchema.refine(value => money(value).gt(0), "Le solde initial doit être supérieur à zéro."),
  openingDate: dateOnlySchema.refine(value => value <= tunisDate().format("YYYY-MM-DD"), "La date du solde initial ne peut pas être dans le futur."),
  reason: z.string().trim().min(3, "Précisez l’origine du solde initial (au moins 3 caractères).").max(2000, "Limitez le motif à 2000 caractères."),
  idempotencyKey: uuidSchema,
  confirmed: z.literal(true, { error: "Confirmez explicitement l’enregistrement de cette ancienne dette." }),
});
