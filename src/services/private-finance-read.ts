import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { assertPrivateFinanceAccess } from "@/server/private-finance-access";
import { tunisDate } from "@/lib/dates";
import { addDays } from "@/lib/scheduling";
import { debtCoverage, FinanceTimeline, salaryForMonth } from "@/lib/private-finance";
import { financeFiltersSchema } from "@/validations/private-finance";
import { ledgerOperation, operationRelations, storedProjection } from "@/services/buvette";
import { buvetteStatistics } from "@/services/buvette-read";
import { readFinancialOverview } from "@/services/financial-read";
import { salarySource } from "@/services/private-finance";
import { operationLabels } from "@/types/buvette";
import { BusinessError } from "@/lib/business-error";
import type { Actor } from "@/services/management-shared";
import type { FinanceEntryRow, FinanceFlow, FinanceOverview } from "@/types/private-finance";

const D = Prisma.Decimal.clone({ precision: 48 });
const day = (date: Date) => date.toISOString().slice(0, 10);
const monthKey = (date: Date | null) => date?.toISOString().slice(0, 7) ?? null;
const min = (a: string, b: string) => a < b ? a : b;

/** Every private read rechecks the DB capability, with one repeatable-read snapshot. No shared cache. */
export async function privateFinanceOverview(input: unknown, actor: Actor): Promise<FinanceOverview> {
  const filters = financeFiltersSchema.parse(input);
  const now = new Date(), today = tunisDate(now).format("YYYY-MM-DD");
  const from = filters.from ?? tunisDate(now).startOf("month").format("YYYY-MM-DD"), to = filters.to ?? today;
  if (from > to) throw new BusinessError("La fin de période doit suivre le début.");
  const effectiveTo = min(to, today), year = filters.year ?? Number(from.slice(0, 4));
  return db.$transaction(async tx => {
    await assertPrivateFinanceAccess(tx, actor);
    const [storedEntries, contributors, config, salary, receipts, operations, operational, audit] = await Promise.all([
      tx.financeEntry.findMany({ include: { contributor: { select: { name: true } }, recordedBy: { select: { displayName: true } }, replacement: { select: { id: true } } }, orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }, { id: "asc" }] }),
      tx.financeContributor.findMany({ orderBy: [{ name: "asc" }, { id: "asc" }] }),
      tx.financeDebtConfiguration.findFirst({ orderBy: { sequence: "desc" } }), salarySource(tx),
      tx.professorPayment.findMany({ where: { voidedAt: null, paymentDate: { lte: new Date(`${today}T00:00:00Z`) } }, select: { id: true, amount: true, paymentDate: true, teacher: { select: { firstName: true, lastName: true } } }, orderBy: [{ paymentDate: "desc" }, { id: "asc" }] }),
      tx.buvetteOperation.findMany({ where: { voidedAt: null, occurredAt: { lte: now } }, include: operationRelations, orderBy: [{ occurredAt: "desc" }, { id: "asc" }] }),
      readFinancialOverview(tx, "1900-01-01", today),
      tx.financeAudit.findMany({ include: { admin: { select: { displayName: true } } }, orderBy: [{ createdAt: "desc" }, { id: "asc" }] }),
    ]);
    const entries: FinanceEntryRow[] = storedEntries.map(row => ({ id: row.id, kind: row.kind, activity: row.activity, amount: row.amount.toFixed(3), effectiveDate: day(row.effectiveDate), reason: row.reason, notes: row.notes,
      personName: row.personName, concernedMonth: monthKey(row.concernedMonth), salaryMonth: monthKey(row.salaryMonth), contributorId: row.contributorId, contributorName: row.contributor?.name ?? null, acknowledged: row.acknowledged,
      recordedByName: row.recordedBy.displayName, replacesId: row.replacesId, replacementId: row.replacement?.id ?? null, voidedAt: row.voidedAt?.toISOString() ?? null, voidReason: row.voidReason, createdAt: row.createdAt.toISOString() }));
    const valid = entries.filter(row => !row.voidedAt && row.effectiveDate <= today);
    const buvetteRows = operations.map(row => {
      if (!row.revisions[0]) throw new BusinessError("Une opération de buvette exige un rapprochement avant le calcul du bilan.", 409);
      const operation = ledgerOperation(row);
      const stats = buvetteStatistics([{ ...operation, projection: storedProjection(row.revisions[0]?.payload) }]);
      return { id: row.id, date: tunisDate(row.occurredAt).format("YYYY-MM-DD"), label: operationLabels[row.kind], revenue: stats.revenue, costs: new D(stats.revenue).minus(stats.netProfit).toFixed(3), net: stats.netProfit };
    });
    const flows: FinanceFlow[] = [
      ...receipts.map(row => ({ date: day(row.paymentDate), source: "RECEIPT" as const, amount: row.amount.toFixed(3) })),
      ...buvetteRows.map(row => ({ date: row.date, source: "BUVETTE" as const, amount: row.net, revenue: row.revenue, cost: row.costs })),
      ...valid.map(row => ({ date: row.effectiveDate, source: row.kind, activity: row.activity ?? undefined, amount: row.amount, contributorId: row.contributorId ?? undefined })),
    ];
    const timeline = new FinanceTimeline(flows);
    const debtConfiguration = config ? { id: config.id, initialAmount: config.initialAmount.toFixed(3), trackingStartDate: day(config.trackingStartDate) } : null;
    const coverageAt = (date: string) => debtCoverage(timeline, debtConfiguration, min(date, today));
    const months = Array.from({ length: 12 }, (_, index) => {
      const key = `${year}-${String(index + 1).padStart(2, "0")}`, start = `${key}-01`, end = tunisDate(`${start}T12:00:00+01:00`).endOf("month").format("YYYY-MM-DD");
      return { month: key, totals: timeline.between(start, min(end, today)), start: coverageAt(addDays(start, -1)), end: coverageAt(end) };
    });
    const firstMonth = from.slice(0, 7), lastMonth = to.slice(0, 7), salaryMonths: FinanceOverview["salary"]["months"] = [];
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
    return {
      period: { from, to, effectiveTo, year }, today, totals: timeline.between(from, effectiveTo), cumulative: timeline.through(effectiveTo), debtConfiguration,
      coverage: coverageAt(to), periodStartCoverage: coverageAt(addDays(from, -1)), currentCoverage: coverageAt(today), months,
      annual: { year, totals: timeline.between(`${year}-01-01`, min(`${year}-12-31`, today)), closing: coverageAt(`${year}-12-31`) },
      entries: entries.filter(row => row.effectiveDate >= from && row.effectiveDate <= to),
      contributors: contributors.map(row => {
        const contributions = byContributor.get(row.id) ?? [];
        const selected = contributions.filter(entry => inPeriod(entry.effectiveDate));
        const cumulative = contributions.filter(entry => entry.effectiveDate <= effectiveTo && (!config || entry.effectiveDate >= day(config.trackingStartDate)));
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
