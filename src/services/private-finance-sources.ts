import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { tunisDate } from "@/lib/dates";
import { BusinessError } from "@/lib/business-error";
import { ledgerOperation, operationRelations, storedProjection } from "@/services/buvette";
import { buvetteStatistics } from "@/services/buvette-read";
import { operationLabels } from "@/types/buvette";
import type { Transaction } from "@/services/management-shared";
import type { FinanceEntryRow, FinanceFlow, FinanceSourceFamily, FinanceSourceLineage } from "@/types/private-finance";

const D = Prisma.Decimal.clone({ precision: 48 });
const day = (date: Date) => date.toISOString().slice(0, 10);
const month = (date: Date | null) => date?.toISOString().slice(0, 7) ?? null;

/** Same canonical source rules as the existing private balance, plus original identities. */
export async function readPrivateFinanceSources(tx: Transaction, now: Date) {
  const today = tunisDate(now).format("YYYY-MM-DD");
  const [storedEntries, allReceipts, allOperations] = await Promise.all([
    tx.financeEntry.findMany({ include: { contributor: { select: { name: true } }, recordedBy: { select: { displayName: true } }, replacement: { select: { id: true } } }, orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }, { id: "asc" }] }),
    tx.professorPayment.findMany({ include: { teacher: { select: { firstName: true, lastName: true } } }, orderBy: [{ paymentDate: "desc" }, { id: "asc" }] }),
    tx.buvetteOperation.findMany({ include: { ...operationRelations, revisions: { orderBy: { version: "desc" } }, replaces: { select: { originalId: true } } }, orderBy: [{ occurredAt: "desc" }, { id: "asc" }] }),
  ]);
  const entries: FinanceEntryRow[] = storedEntries.map(row => ({ id: row.id, kind: row.kind, activity: row.activity, amount: row.amount.toFixed(3), effectiveDate: day(row.effectiveDate), reason: row.reason, notes: row.notes,
    personName: row.personName, concernedMonth: month(row.concernedMonth), salaryMonth: month(row.salaryMonth), contributorId: row.contributorId, contributorName: row.contributor?.name ?? null, acknowledged: row.acknowledged,
    recordedByName: row.recordedBy.displayName, replacesId: row.replacesId, replacementId: row.replacement?.id ?? null, voidedAt: row.voidedAt?.toISOString() ?? null, voidReason: row.voidReason, createdAt: row.createdAt.toISOString() }));
  const receipts = allReceipts.filter(row => !row.voidedAt && day(row.paymentDate) <= today);
  const operations = allOperations.filter(row => !row.voidedAt && row.occurredAt <= now);
  const buvetteRows = operations.map(row => {
    if (!row.revisions[0]) throw new BusinessError("Une opération de buvette exige un rapprochement avant le calcul du bilan.", 409);
    const operation = ledgerOperation(row), stats = buvetteStatistics([{ ...operation, projection: storedProjection(row.revisions[0].payload) }]);
    return { id: row.id, date: tunisDate(row.occurredAt).format("YYYY-MM-DD"), label: operationLabels[row.kind], revenue: stats.revenue, costs: new D(stats.revenue).minus(stats.netProfit).toFixed(3), net: stats.netProfit };
  });
  const valid = entries.filter(row => !row.voidedAt && row.effectiveDate <= today);
  const flowsById = new Map<string, FinanceFlow>([
    ...receipts.map(row => [row.id, { date: day(row.paymentDate), source: "RECEIPT" as const, amount: row.amount.toFixed(3) }] as const),
    ...buvetteRows.map(row => [row.id, { date: row.date, source: "BUVETTE" as const, amount: row.net, revenue: row.revenue, cost: row.costs }] as const),
    ...valid.map(row => [row.id, { date: row.effectiveDate, source: row.kind, activity: row.activity ?? undefined, amount: row.amount, contributorId: row.contributorId ?? undefined }] as const),
  ]);
  const sources: FinanceSourceLineage[] = [];
  function collect<T extends { id: string; createdAt: Date }>(family: FinanceSourceFamily, rows: T[], parent: (row: T) => string | null, effectiveDay: (row: T) => string, effectiveInstant: (row: T) => string | null, label: (row: T) => string, extra?: (chain: T[]) => Partial<FinanceSourceLineage>) {
    const byId = new Map(rows.map(row => [row.id, row])), replaced = new Set(rows.map(parent).filter((id): id is string => !!id));
    for (const leaf of rows) {
      if (replaced.has(leaf.id)) continue;
      let root = leaf; const visited = new Set<string>(), chain = [leaf];
      while (parent(root)) {
        if (visited.has(root.id)) throw new BusinessError("Historique financier circulaire : rapprochement requis.", 409);
        visited.add(root.id);
        const original = byId.get(parent(root)!);
        if (!original) throw new BusinessError("Historique financier incomplet : rapprochement requis.", 409);
        root = original;
        chain.push(root);
      }
      sources.push({ family, rootId: root.id, currentId: leaf.id, originDate: effectiveDay(root), originAt: effectiveInstant(root), recordedAt: root.createdAt.toISOString(), label: label(leaf), flow: flowsById.get(leaf.id) ?? null, ...extra?.(chain) });
    }
  }
  const entryLabels = { INCOME: "Revenu", EXPENSE: "Dépense", SALARY_PAYMENT: "Salaire payé", CONTRIBUTION: "Apport", DEBT: "Dette supplémentaire" };
  collect("ENTRY", storedEntries, row => row.replacesId, row => day(row.effectiveDate), () => null, row => `${entryLabels[row.kind]} · ${row.reason}`);
  collect("RECEIPT", allReceipts, row => row.replacesId, row => day(row.paymentDate), () => null, row => `Encaissement · ${row.teacher.firstName} ${row.teacher.lastName}`);
  const byOperationId = new Map(allOperations.map(row => [row.id, row]));
  const buvetteRoot = (id: string): string | null => {
    let row = byOperationId.get(id); const visited = new Set<string>();
    while (row?.replaces) {
      if (visited.has(row.id)) throw new BusinessError("Historique de buvette circulaire : rapprochement requis.", 409);
      visited.add(row.id); row = byOperationId.get(row.replaces.originalId);
    }
    return row?.id ?? null;
  };
  collect("BUVETTE", allOperations, row => row.replaces?.originalId ?? null, row => tunisDate(row.occurredAt).format("YYYY-MM-DD"), row => row.occurredAt.toISOString(), row => operationLabels[row.kind], chain => ({
    valuationChanges: chain.flatMap(row => {
      const operation = ledgerOperation(row), revisions = [...row.revisions].sort((a, b) => a.version - b.version);
      return revisions.slice(1).map((revision, index) => {
        const projection = storedProjection(revision.payload), previous = buvetteStatistics([{ ...operation, projection: storedProjection(revisions[index].payload) }]), next = buvetteStatistics([{ ...operation, projection }]);
        return { operationId: row.id, version: revision.version, causeRootId: projection.cause?.operationId ? buvetteRoot(projection.cause.operationId) : null,
          netDelta: new D(next.netProfit).minus(previous.netProfit).toFixed(3), costDelta: new D(previous.netProfit).minus(next.netProfit).toFixed(3) };
      }).filter(change => change.netDelta !== "0.000");
    }),
  }));
  return { entries, valid, receipts, buvetteRows, sources, flows: [...flowsById.values()] };
}
