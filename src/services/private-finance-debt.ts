import "server-only";
import { createHash } from "node:crypto";
import { tunisDate } from "@/lib/dates";
import { debtCoverage, FinanceTimeline, summarizeFinance } from "@/lib/private-finance";
import { excludedReferenceRoots, readDebtSnapshot, referenceFlows } from "@/lib/finance-debt-reference";
import type { Transaction } from "@/services/management-shared";
import type { DebtConfiguration, DebtReferenceSnapshot, FinanceOverview, FinanceSourceLineage } from "@/types/private-finance";

/** Read the database clock only after all source locks have been acquired. */
export async function financeReferenceInstant(tx: Transaction) {
  const [row] = await tx.$queryRaw<{ instant: string }[]>`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS instant`;
  return new Date(row.instant);
}

export function createDebtSnapshot(sources: FinanceSourceLineage[], now: Date): DebtReferenceSnapshot {
  const sorted = [...sources].sort((a, b) => `${a.family}:${a.rootId}`.localeCompare(`${b.family}:${b.rootId}`));
  const valuationCutoffs: Record<string, number> = {};
  for (const source of sorted) for (const change of source.valuationChanges ?? []) valuationCutoffs[change.operationId] = Math.max(valuationCutoffs[change.operationId] ?? 0, change.version);
  return { version: 1, capturedAt: now.toISOString(), excludedRoots: excludedReferenceRoots(sorted, now.toISOString()),
    sourceDigest: createHash("sha256").update(JSON.stringify(sorted)).digest("hex"),
    sourceCounts: { ENTRY: sorted.filter(row => row.family === "ENTRY").length, RECEIPT: sorted.filter(row => row.family === "RECEIPT").length, BUVETTE: sorted.filter(row => row.family === "BUVETTE").length },
    historicalTotals: summarizeFinance(sorted.flatMap(row => row.flow ? [row.flow] : [])),
    valuationCutoffs };
}

export async function readFinanceDebtState(tx: Transaction, sources: FinanceSourceLineage[], historical: FinanceTimeline, today: string) {
  const corrections = { orderBy: { sequence: "asc" as const }, include: { admin: { select: { displayName: true } } } };
  const [references, legacy, decisions] = await Promise.all([
    tx.financeDebtReference.findMany({ orderBy: { sequence: "asc" }, include: { admin: { select: { displayName: true } }, corrections } }),
    tx.financeDebtConfiguration.findMany({ orderBy: { sequence: "asc" }, include: { corrections } }),
    tx.financeDebtDecision.findMany({ orderBy: { sequence: "asc" } }),
  ]);
  const latest = references.at(-1), old = legacy.at(-1);
  function configuration(row: typeof references[number] | typeof legacy[number]): DebtConfiguration {
    const correction = row.corrections.at(-1), instant = "referenceAt" in row ? row.referenceAt.toISOString() : null;
    return { id: row.id, versionId: correction?.id ?? row.id, mode: instant ? "INSTANT" : "LEGACY_DATE", initialAmount: (correction?.initialAmount ?? row.initialAmount).toFixed(3),
      trackingStartDate: instant ? tunisDate(instant).format("YYYY-MM-DD") : (row as typeof legacy[number]).trackingStartDate.toISOString().slice(0, 10), referenceAt: instant,
      notes: "notes" in row ? row.notes : null };
  }
  const current = latest ?? old, config = current ? configuration(current) : null;
  const byReference = new Map(references.map(row => {
    const snapshot = readDebtSnapshot(row.snapshot);
    if (snapshot.capturedAt !== row.referenceAt.toISOString()) throw new Error("Référence financière incohérente.");
    const choices = decisions.filter(choice => choice.referenceId === row.id).map(choice => ({ ...choice, decidedAt: choice.decidedAt.toISOString() }));
    return [row.id, { snapshot, choices }] as const;
  }));
  function selection(row: typeof references[number], cutoff = today) {
    const ref = byReference.get(row.id)!;
    return referenceFlows(sources, ref.snapshot, ref.choices, cutoff);
  }
  function coverageAt(cutoff: string) {
    const date = cutoff < today ? cutoff : today;
    const row = references.filter(row => tunisDate(row.referenceAt).format("YYYY-MM-DD") <= date).at(-1);
    if (row) return debtCoverage(new FinanceTimeline(selection(row, date).flows), configuration(row), date);
    // Legacy references have only a date. Preserve their exact original meaning.
    return debtCoverage(historical, old ? configuration(old) : null, date);
  }
  const selected = latest ? selection(latest) : null;
  const referenceTimeline = latest ? new FinanceTimeline(selected!.flows) : null;
  const referenceTotals = referenceTimeline?.through(today) ?? (old ? historical.between(configuration(old).trackingStartDate, today) : null);
  const history: FinanceOverview["debtHistory"] = [
    ...legacy.map(row => ({ ...configuration(row), originalAmount: row.initialAmount.toFixed(3), reason: "Configuration historique conservée sans réinitialisation", adminName: "Historique existant", corrections: row.corrections.map(c => ({ id: c.id, initialAmount: c.initialAmount.toFixed(3), reason: c.reason, createdAt: c.createdAt.toISOString(), adminName: c.admin.displayName })) })),
    ...references.map(row => ({ ...configuration(row), originalAmount: row.initialAmount.toFixed(3), reason: row.reason, adminName: row.admin.displayName, corrections: row.corrections.map(c => ({ id: c.id, initialAmount: c.initialAmount.toFixed(3), reason: c.reason, createdAt: c.createdAt.toISOString(), adminName: c.admin.displayName })) })),
  ];
  return { config, current, latest, old, configuration, coverageAt, referenceTotals, referenceTimeline, referenceFlows: selected?.flows ?? [], participation: selected?.participation ?? [], history };
}
