import { revalidatePath } from "next/cache";
import { adminApi, readInput } from "@/server/api";
import { categorySchema } from "@/validations/buvette";
import { createBuvetteCategory } from "@/services/buvette";
export async function POST(request: Request) {
  return adminApi(request, async actor => { const result = await createBuvetteCategory(await readInput(request, categorySchema), actor); revalidatePath("/buvette", "layout"); return result; }, 201);
}
