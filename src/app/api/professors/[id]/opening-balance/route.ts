import { adminApi, readInput } from "@/server/api";
import { refreshFinancialViews } from "@/server/financial-views";
import { createOpeningBalance } from "@/services/opening-balances";
import { openingBalanceSchema } from "@/validations/opening-balances";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminApi(request, async actor => refreshFinancialViews(createOpeningBalance((await params).id, await readInput(request, openingBalanceSchema), actor)), 201);
}
