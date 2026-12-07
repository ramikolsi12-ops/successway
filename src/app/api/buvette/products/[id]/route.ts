import { revalidatePath } from "next/cache";
import { adminApi, readInput } from "@/server/api";
import { productSchema } from "@/validations/buvette";
import { saveBuvetteProduct } from "@/services/buvette";
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  return adminApi(request, async actor => { const { id } = await context.params; const result = await saveBuvetteProduct(await readInput(request, productSchema), actor, id); revalidatePath("/buvette", "layout"); return result; });
}
