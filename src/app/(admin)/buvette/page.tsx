import { requireAdministrator } from "@/server/authorization";
import { buvetteOverview } from "@/services/buvette-read";
import { BuvetteView } from "@/features/buvette/buvette-view";
export const metadata = { title: "Buvette" };
export default async function BuvettePage() {
  await requireAdministrator();
  return <BuvetteView initialData={await buvetteOverview()} />;
}
