import { revalidatePath } from "next/cache";
import { adminApi, readInput } from "@/server/api";
import { operationSchema } from "@/validations/buvette";
import { createBuvetteOperation } from "@/services/buvette";
export async function POST(request: Request) {
  return adminApi(request, async actor => { const result = await createBuvetteOperation(await readInput(request, operationSchema), actor); revalidatePath("/buvette", "layout"); return result; }, 201);
}
