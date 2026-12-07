import { notFound } from "next/navigation";
import { requireAdministrator } from "@/server/authorization";
import { buvetteOverview } from "@/services/buvette-read";
import { BuvetteView } from "@/features/buvette/buvette-view";
import { buvetteSections, sectionKind } from "@/features/buvette/shared";
export const metadata = { title: "Buvette" };
export default async function BuvetteSectionPage({ params }: { params: Promise<{ section: string }> }) {
  await requireAdministrator();
  const { section } = await params;
  const entry = buvetteSections.find(item => item.key === section);
  if (!entry) notFound();
  return <BuvetteView key={entry.key} section={entry.key} initialData={await buvetteOverview({ kind: sectionKind[entry.key] })} />;
}
