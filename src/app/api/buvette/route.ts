import { adminApi } from "@/server/api";
import { buvetteOverview } from "@/services/buvette-read";
export async function GET(request: Request) {
  return adminApi(request, () => buvetteOverview(Object.fromEntries(new URL(request.url).searchParams)));
}
