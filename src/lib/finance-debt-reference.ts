import { tunisDate } from "@/lib/dates";
import { Prisma } from "@/generated/prisma/client";
import { BusinessError } from "@/lib/business-error";
import type { DebtParticipation, DebtReferenceSnapshot, FinanceFlow, FinanceSourceLineage, FinanceSourceFamily } from "@/types/private-finance";
const D = Prisma.Decimal.clone({ precision: 48 });

export const financeSourceKey = (family: FinanceSourceFamily, rootId: string) => `${family}:${rootId}`;
export type DebtDecision = { id: string; family: string; rootId: string; included: boolean; reason: string; decidedAt: string };

export function readDebtSnapshot(value: unknown): DebtReferenceSnapshot {
  const snapshot = value as DebtReferenceSnapshot | null;
  if (snapshot?.version !== 1 || !Array.isArray(snapshot.excludedRoots) || !snapshot.excludedRoots.every(key => typeof key === "string") || !snapshot.capturedAt || !snapshot.historicalTotals || !snapshot.sourceDigest) {
    throw new Error("Référence financière illisible : rapprochement requis.");
  }
  return snapshot;
}

/** Classify immutable source lineages, never the replacement row's creation time. */
export function referenceFlows(sources: FinanceSourceLineage[], snapshot: DebtReferenceSnapshot, decisions: DebtDecision[] = [], cutoff?: string) {
  const excluded = new Set(snapshot.excludedRoots), referenceDay = tunisDate(snapshot.capturedAt).format("YYYY-MM-DD");
  const choices = new Map(decisions.filter(row => !cutoff || tunisDate(row.decidedAt).format("YYYY-MM-DD") <= cutoff).map(row => [financeSourceKey(row.family as FinanceSourceFamily, row.rootId), row]));
  const byKey = new Map(sources.map(row => [financeSourceKey(row.family, row.rootId), row]));
  const ambiguousSource = (row: FinanceSourceLineage) => row.originAt ? row.originAt <= snapshot.capturedAt : row.originDate < referenceDay;
  const participates = (family: FinanceSourceFamily, rootId: string) => {
    const key = financeSourceKey(family, rootId), origin = byKey.get(key);
    if (excluded.has(key)) return false;
    if (!origin) throw new BusinessError("Origine d’une valorisation introuvable : rapprochement financier requis.", 409);
    return choices.get(key)?.included ?? !ambiguousSource(origin);
  };
  const flows: FinanceFlow[] = [], participation: DebtParticipation[] = [];
  for (const source of sources) {
    const key = financeSourceKey(source.family, source.rootId);
    // A pre-reference original stays excluded after every correction or cancellation.
    if (excluded.has(key) || !source.flow) continue;
    const ambiguous = ambiguousSource(source);
    const flow = { ...source.flow };
    // FIFO may be revalued by a correction of an OLD stock operation. Remove
    // only that revision delta, never a whole new sale or a current correction.
    // Accumulate across replacements so correcting a new sale cannot re-import it.
    for (const change of source.valuationChanges ?? []) {
      if (change.version <= (snapshot.valuationCutoffs?.[change.operationId] ?? 0)) continue;
      if (!change.causeRootId) throw new BusinessError("Une révision de stock manque de justification : rapprochement financier requis.", 409);
      if (!participates("BUVETTE", change.causeRootId)) {
        flow.amount = new D(flow.amount).minus(change.netDelta).toFixed(3);
        flow.cost = new D(flow.cost ?? "0").minus(change.costDelta).toFixed(3);
      }
    }
    const decision = choices.get(key);
    participation.push({ family: source.family, rootId: source.rootId, currentId: source.currentId, label: source.label, date: source.originDate,
      amount: flow.amount, historicalAdjustment: new D(flow.amount).minus(source.flow.amount).toFixed(3), status: decision ? decision.included ? "INCLUDED" : "HISTORICAL" : ambiguous ? "PENDING" : "INCLUDED", decisionId: decision?.id ?? null, reason: decision?.reason ?? null });
    if (!ambiguous && !decision) { flows.push({ ...flow, date: source.originDate }); continue; }
    // Explicit new cash effects take effect on the day of the owner's decision;
    // they cannot silently rewrite coverage before that acknowledgement.
    if (decision?.included) flows.push({ ...flow, date: ambiguous ? tunisDate(decision.decidedAt).format("YYYY-MM-DD") : source.originDate });
  }
  return { flows, participation };
}

/** Known future-dated originals are not historical cash effects at the snapshot. */
export function excludedReferenceRoots(sources: FinanceSourceLineage[], instant: string) {
  const day = tunisDate(instant).format("YYYY-MM-DD");
  return sources.filter(row => row.originAt ? row.originAt <= instant : row.originDate <= day)
    .map(row => financeSourceKey(row.family, row.rootId)).sort();
}
