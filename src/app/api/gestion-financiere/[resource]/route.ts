import { privateFinanceApi } from "@/server/private-finance-access";
import { readInput } from "@/server/api";
import { BusinessError } from "@/lib/business-error";
import { financeContributorSchema, financeDebtConfigSchema, financeDebtDecisionSchema, financeEntrySchema, financeSalaryOverrideSchema, financeSalaryRuleSchema } from "@/validations/private-finance";
import { saveFinanceContributor, saveFinanceDebtConfiguration, saveFinanceDebtDecision, saveFinanceEntry, saveFinanceSalaryOverride, saveFinanceSalaryRule } from "@/services/private-finance";

export async function POST(request: Request, context: RouteContext<"/api/gestion-financiere/[resource]">) {
  return privateFinanceApi(request, async actor => {
    const { resource } = await context.params;
    switch (resource) {
      case "ecritures": return saveFinanceEntry(await readInput(request, financeEntrySchema), actor);
      case "contributeurs": return saveFinanceContributor(await readInput(request, financeContributorSchema), actor);
      case "salaire-defaut": return saveFinanceSalaryRule(await readInput(request, financeSalaryRuleSchema), actor);
      case "salaire-exception": return saveFinanceSalaryOverride(await readInput(request, financeSalaryOverrideSchema), actor);
      case "configuration-dette": return saveFinanceDebtConfiguration(await readInput(request, financeDebtConfigSchema), actor);
      case "decision-dette": return saveFinanceDebtDecision(await readInput(request, financeDebtDecisionSchema), actor);
      default: throw new BusinessError("Ressource introuvable.", 404);
    }
  }, 201);
}
