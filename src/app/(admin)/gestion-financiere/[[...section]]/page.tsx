import { notFound } from "next/navigation";
import { requirePrivateFinance } from "@/server/private-finance-access";
import { privateFinanceOverview } from "@/services/private-finance-read";
import { financeSections, type FinanceSection } from "@/types/private-finance";
import { PrivateFinanceView } from "@/features/private-finance/finance-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Gestion financière privée" };
export default async function PrivateFinancePage({ params }: PageProps<"/gestion-financiere/[[...section]]">) {
  const actor = await requirePrivateFinance();
  const { section: segments } = await params;
  const section = segments?.[0] ?? "";
  if ((segments?.length ?? 0) > 1 || !financeSections.some(row => row.key === section)) notFound();
  return <PrivateFinanceView key={section} initialData={await privateFinanceOverview(section ? {} : { mode: "global" }, actor)} section={section as FinanceSection} />;
}
