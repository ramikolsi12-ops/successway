import { privateFinanceApi } from "@/server/private-finance-access";
import { readInput } from "@/server/api";
import { BusinessError } from "@/lib/business-error";
import { financeContributorSchema, financeEntrySchema, financeVoidSchema } from "@/validations/private-finance";
import { saveFinanceContributor, saveFinanceEntry, voidFinanceEntry } from "@/services/private-finance";

export async function PATCH(request: Request, context: RouteContext<"/api/gestion-financiere/[resource]/[id]">) {
  return privateFinanceApi(request, async actor => {
    const { resource, id } = await context.params;
    if (resource === "ecritures") return saveFinanceEntry(await readInput(request, financeEntrySchema), actor, id);
    if (resource === "contributeurs") return saveFinanceContributor(await readInput(request, financeContributorSchema), actor, id);
    throw new BusinessError("Ressource introuvable.", 404);
  });
}
export async function DELETE(request: Request, context: RouteContext<"/api/gestion-financiere/[resource]/[id]">) {
  return privateFinanceApi(request, async actor => {
    const { resource, id } = await context.params;
    if (resource !== "ecritures") throw new BusinessError("Cette ressource ne peut pas être supprimée.", 405);
    return voidFinanceEntry(id, await readInput(request, financeVoidSchema), actor);
  });
}
