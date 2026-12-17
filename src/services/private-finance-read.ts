import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { assertPrivateFinanceAccess } from "@/server/private-finance-access";
import { tunisDate } from "@/lib/dates";
import { addDays } from "@/lib/scheduling";
import { FinanceTimeline, salaryForMonth } from "@/lib/private-finance";
import { financeFiltersSchema } from "@/validations/private-finance";
import { readFinancialOverview } from "@/services/financial-read";
import { salarySource } from "@/services/private-finance";
import { readPrivateFinanceSources } from "@/services/private-finance-sources";
import { readFinanceDebtState } from "@/services/private-finance-debt";
import { BusinessError } from "@/lib/business-error";
import type { Actor } from "@/services/management-shared";
import type { FinanceEntryRow, FinanceOverview } from "@/types/private-finance";

const D = Prisma.Decimal.clone({ precision: 48 });
const day = (date: Date) => date.toISOString().slice(0, 10);
const min = (a: string, b: string) => a < b ? a : b;

/** One authenticated snapshot. Global mode ignores all manual temporal filters. */
export async function privateFinanceOverview(input: unknown, actor: Actor): Promise<FinanceOverview> {
  const isGlobal = !!input && typeof input === "object" && "mode" in input && input.mode === "global";
  const filters = financeFiltersSchema.parse(isGlobal ? { mode: "global" } : input);
  const now = new Date(), today = tunisDate(now).format("YYYY-MM-DD");
  const from = isGlobal ? "1900-01-01" : filters.from ?? tunisDate(now).startOf("month").format("YYYY-MM-DD");
  const to = isGlobal ? today : filters.to ?? today;
  if (from > to) throw new BusinessError("La fin de période doit suivre le début.");
  const effectiveTo = min(to, today), year = isGlobal ? Number(today.slice(0, 4)) : filters.year ?? Number(from.slice(0, 4));
  return db.$transaction(async tx => {
    await assertPrivateFinanceAccess(tx, actor);
    const [source, contributors, salary, operational, audit] = await Promise.all([
      readPrivateFinanceSources(tx, now), tx.financeContributor.findMany({ orderBy: [{ name: "asc" }, { id: "asc" }] }), salarySource(tx),
      readFinancialOverview(tx, "1900-01-01", today),
      tx.financeAudit.findMany({ include: { admin: { select: { displayName: true } } }, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
    ]);
    const { entries, valid, receipts, buvetteRows } = source, timeline = new FinanceTimeline(source.flows);
    const debt = await readFinanceDebtState(tx, source.sources, timeline, today);
    const months = Array.from({ length: 12 }, (_, index) => {
      const key = isGlobal ? tunisDate(now).startOf("month").subtract(11 - index, "month").format("YYYY-MM") : `${year}-${String(index + 1).padStart(2, "0")}`;
      const start = `${key}-01`, end = tunisDate(`${start}T12:00:00+01:00`).endOf("month").format("YYYY-MM-DD");
      const monthlyTimeline = isGlobal ? debt.referenceTimeline : timeline;
      return { month: key, totals: (monthlyTimeline ?? timeline).between(start, min(end, today)), start: debt.coverageAt(addDays(start, -1)), end: debt.coverageAt(end) };
    });
    // A global overview has no salary-period selection; avoid generating 1,500 months.
    const firstMonth = isGlobal ? today.slice(0, 7) : from.slice(0, 7), lastMonth = isGlobal ? firstMonth : to.slice(0, 7);
    const salaryMonths: FinanceOverview["salary"]["months"] = [];
    let cursor = tunisDate(`${firstMonth}-01T12:00:00+01:00`);
    const validSalaryPayments = valid.filter(row => row.kind === "SALARY_PAYMENT").map(row => ({ salaryMonth: row.salaryMonth!, amount: row.amount }));
    while (cursor.format("YYYY-MM") <= lastMonth) {
      salaryMonths.push(salaryForMonth(cursor.format("YYYY-MM"), salary.rules, salary.overrides, validSalaryPayments)); cursor = cursor.add(1, "month");
    }
    const sumSalary = (key: "expected" | "paid" | "remaining") => salaryMonths.reduce((sum, row) => sum.plus(row[key] ?? "0"), new D(0)).toFixed(3);
    const inPeriod = (date: string) => date >= from && date <= effectiveTo;
    const byContributor = new Map<string, FinanceEntryRow[]>();
    for (const entry of valid) if (entry.kind === "CONTRIBUTION" && entry.contributorId) {
      const list = byContributor.get(entry.contributorId) ?? []; list.push(entry); byContributor.set(entry.contributorId, list);
    }
    const referenceContributors = contributors.map(row => ({ id: row.id, name: row.name,
      amount: debt.referenceFlows.filter(flow => flow.source === "CONTRIBUTION" && flow.contributorId === row.id).reduce((sum, flow) => sum.plus(flow.amount), new D(0)).toFixed(3) }));
    if (debt.config?.mode === "LEGACY_DATE") for (const contributor of referenceContributors) contributor.amount = (byContributor.get(contributor.id) ?? []).filter(row => row.effectiveDate >= debt.config!.trackingStartDate).reduce((sum, row) => sum.plus(row.amount), new D(0)).toFixed(3);
    return {
      mode: isGlobal ? "GLOBAL" : "PERIOD", period: { from, to, effectiveTo, year }, today,
      totals: timeline.between(from, effectiveTo), cumulative: timeline.through(effectiveTo), debtConfiguration: debt.config,
      referenceTotals: debt.referenceTotals, referenceContributors, debtHistory: debt.history, debtParticipation: debt.participation,
      coverage: debt.coverageAt(to), periodStartCoverage: debt.coverageAt(addDays(from, -1)), currentCoverage: debt.coverageAt(today), months,
      annual: { year, totals: timeline.between(`${year}-01-01`, min(`${year}-12-31`, today)), closing: debt.coverageAt(`${year}-12-31`) },
      entries: entries.filter(row => row.effectiveDate >= from && row.effectiveDate <= to),
      contributors: contributors.map(row => {
        const contributions = byContributor.get(row.id) ?? [], selected = contributions.filter(entry => inPeriod(entry.effectiveDate));
        const cumulative = contributions.filter(entry => entry.effectiveDate <= effectiveTo);
        const sum = (values: FinanceEntryRow[]) => values.reduce((total, entry) => total.plus(entry.amount), new D(0)).toFixed(3);
        return { id: row.id, name: row.name, notes: row.notes, active: row.active, updatedAt: row.updatedAt.toISOString(), period: sum(selected), cumulative: sum(cumulative), count: selected.length, cumulativeCount: cumulative.length };
      }),
      salary: { rules: salary.rules, overrides: salary.overrides, months: salaryMonths,
        payments: entries.filter(row => row.kind === "SALARY_PAYMENT" && row.salaryMonth! >= firstMonth && row.salaryMonth! <= lastMonth),
        expected: sumSalary("expected"), paidForMonths: sumSalary("paid"), remainingForMonths: sumSalary("remaining") },
      receipts: receipts.filter(row => inPeriod(day(row.paymentDate))).map(row => ({ id: row.id, date: day(row.paymentDate), amount: row.amount.toFixed(3), professor: `${row.teacher.firstName} ${row.teacher.lastName}` })),
      buvetteOperations: buvetteRows.filter(row => inPeriod(row.date)), professorRemaining: operational.totals.remaining, sourceIssues: operational.issues,
      audit: audit.map(row => ({ id: row.id, action: row.action, entityType: row.entityType, entityId: row.entityId, reason: row.reason, before: row.before, after: row.after, adminName: row.admin?.displayName ?? "Outil serveur", createdAt: row.createdAt.toISOString() })),
    };
  }, { isolationLevel: "RepeatableRead", timeout: 30000, maxWait: 20000 });
}
