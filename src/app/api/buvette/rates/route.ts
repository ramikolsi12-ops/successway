import { revalidatePath } from "next/cache";
import { adminApi, readInput } from "@/server/api";
import { copyRatesSchema } from "@/validations/buvette";
import { saveCopyRates } from "@/services/buvette";
export async function PATCH(request: Request) {
  return adminApi(request, async actor => { const result = await saveCopyRates(await readInput(request, copyRatesSchema), actor); revalidatePath("/buvette", "layout"); return result; });
}
