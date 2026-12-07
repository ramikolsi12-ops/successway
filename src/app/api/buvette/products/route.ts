import { revalidatePath } from "next/cache";
import { adminApi, readInput } from "@/server/api";
import { productSchema } from "@/validations/buvette";
import { saveBuvetteProduct } from "@/services/buvette";
export async function POST(request: Request) {
  return adminApi(request, async actor => { const result = await saveBuvetteProduct(await readInput(request, productSchema), actor); revalidatePath("/buvette", "layout"); return result; }, 201);
}
