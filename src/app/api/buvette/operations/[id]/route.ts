import { revalidatePath } from "next/cache";
import { adminApi, readInput } from "@/server/api";
import { correctionSchema } from "@/validations/buvette";
import { correctBuvetteOperation } from "@/services/buvette";
import { getBuvetteOperation } from "@/services/buvette-read";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  return adminApi(request, async () => getBuvetteOperation((await context.params).id));
}
export async function PATCH(request: Request, context: Context) {
  return adminApi(request, async actor => { const result = await correctBuvetteOperation((await context.params).id, await readInput(request, correctionSchema), actor); revalidatePath("/buvette", "layout"); return result; });
}
