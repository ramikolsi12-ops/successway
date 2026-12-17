import { privateFinanceApi } from "@/server/private-finance-access";
import { privateFinanceOverview } from "@/services/private-finance-read";

export const dynamic = "force-dynamic";
export function GET(request: Request) {
  return privateFinanceApi(request, actor => privateFinanceOverview(Object.fromEntries(new URL(request.url).searchParams), actor));
}
