import { Prisma } from "@/generated/prisma/client";
import type { Coverage, FinanceFlow, FinanceTotals, SalaryMonthRow, SalaryOverrideRow, SalaryRuleRow } from "@/types/private-finance";

// Exact three-decimal inputs; only the visual percentage is rounded (half up).
const D = Prisma.Decimal.clone({ precision: 48, rounding: Prisma.Decimal.ROUND_HALF_UP });
const fields = ["receipts", "salaryPaid", "centreExpenses", "centreCosts", "centre", "buvette", "buvetteRevenue", "buvetteCosts", "centreIncludingBuvette", "housingIncome", "housingExpenses", "housing", "agricultureIncome", "agricultureExpenses", "agriculture", "net", "contributions", "newDebts", "variation"] as const;
export function emptyFinanceTotals(): FinanceTotals { return Object.fromEntries(fields.map(key => [key, "0.000"])) as FinanceTotals; }
function combine(a: FinanceTotals, b: FinanceTotals, subtract = false): FinanceTotals {
  return Object.fromEntries(fields.map(key => [key, new D(a[key])[subtract ? "minus" : "plus"](b[key]).toFixed(3)])) as FinanceTotals;
}
export function summarizeFinance(flows: FinanceFlow[]): FinanceTotals {
  const values = Object.fromEntries(fields.map(key => [key, new D(0)])) as Record<typeof fields[number], Prisma.Decimal>;
  const add = (key: typeof fields[number], amount: string) => { values[key] = values[key].plus(amount); };
  for (const flow of flows) {
    if (flow.source === "RECEIPT") add("receipts", flow.amount);
    if (flow.source === "SALARY_PAYMENT") add("salaryPaid", flow.amount);
    if (flow.source === "BUVETTE") { add("buvette", flow.amount); add("buvetteRevenue", flow.revenue ?? "0"); add("buvetteCosts", flow.cost ?? "0"); }
    if (flow.source === "EXPENSE" && flow.activity === "CENTRE") add("centreExpenses", flow.amount);
    if (flow.activity === "HOUSING" && flow.source === "INCOME") add("housingIncome", flow.amount);
    if (flow.activity === "HOUSING" && flow.source === "EXPENSE") add("housingExpenses", flow.amount);
    if (flow.activity === "AGRICULTURE" && flow.source === "INCOME") add("agricultureIncome", flow.amount);
    if (flow.activity === "AGRICULTURE" && flow.source === "EXPENSE") add("agricultureExpenses", flow.amount);
    if (flow.source === "CONTRIBUTION") add("contributions", flow.amount);
    if (flow.source === "DEBT") add("newDebts", flow.amount);
  }
  values.centre = values.receipts.minus(values.salaryPaid).minus(values.centreExpenses);
  values.centreCosts = values.salaryPaid.plus(values.centreExpenses);
  values.centreIncludingBuvette = values.centre.plus(values.buvette);
  values.housing = values.housingIncome.minus(values.housingExpenses);
  values.agriculture = values.agricultureIncome.minus(values.agricultureExpenses);
  values.net = values.centre.plus(values.buvette).plus(values.housing).plus(values.agriculture);
  values.variation = values.net.plus(values.contributions).minus(values.newDebts);
  return Object.fromEntries(fields.map(key => [key, values[key].toFixed(3)])) as FinanceTotals;
}

/** One daily prefix index per coherent snapshot; all charts and summaries share it. */
export class FinanceTimeline {
  private readonly days: string[];
  private readonly cumulative: FinanceTotals[];
  constructor(flows: FinanceFlow[]) {
    const daily = new Map<string, FinanceFlow[]>();
    for (const flow of flows) { const rows = daily.get(flow.date) ?? []; rows.push(flow); daily.set(flow.date, rows); }
    this.days = [...daily.keys()].sort();
    let total = emptyFinanceTotals();
    this.cumulative = this.days.map(day => { total = combine(total, summarizeFinance(daily.get(day)!)); return total; });
  }
  through(date: string): FinanceTotals {
    let lo = 0, hi = this.days.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (this.days[mid] <= date) lo = mid + 1; else hi = mid; }
    return lo ? this.cumulative[lo - 1] : emptyFinanceTotals();
  }
  between(from: string, to: string): FinanceTotals {
    if (to < from) return emptyFinanceTotals();
    // Subtract only the prefix strictly before the starting day.
    let lo = 0, hi = this.days.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (this.days[mid] < from) lo = mid + 1; else hi = mid; }
    return combine(this.through(to), lo ? this.cumulative[lo - 1] : emptyFinanceTotals(), true);
  }
}

export function debtCoverage(timeline: FinanceTimeline, config: { initialAmount: string; trackingStartDate: string } | null, cutoff: string): Coverage {
  const base = { cutoff, cumulativeNet: "0.000", cumulativeContributions: "0.000", newDebts: "0.000", totalContribution: "0.000", signed: null, remaining: null, excess: null, percent: null };
  if (!config) return { ...base, status: "CONFIGURATION_REQUIRED", initial: null, reference: null };
  if (cutoff < config.trackingStartDate) return { ...base, status: "NOT_STARTED", initial: config.initialAmount, reference: config.initialAmount };
  const totals = timeline.between(config.trackingStartDate, cutoff);
  const reference = new D(config.initialAmount).plus(totals.newDebts), contribution = new D(totals.net).plus(totals.contributions), signed = contribution.minus(reference);
  const percent = reference.isZero() ? (signed.gte(0) ? 100 : 0) : D.max(0, D.min(100, contribution.div(reference).mul(100))).toDecimalPlaces(2).toNumber();
  return { cutoff, status: "ACTIVE", initial: config.initialAmount, reference: reference.toFixed(3), cumulativeNet: totals.net, cumulativeContributions: totals.contributions, newDebts: totals.newDebts,
    totalContribution: contribution.toFixed(3), signed: signed.toFixed(3), remaining: D.max(0, signed.negated()).toFixed(3), excess: D.max(0, signed).toFixed(3), percent };
}

export function salaryForMonth(month: string, rules: Pick<SalaryRuleRow, "effectiveMonth" | "amount">[], overrides: Pick<SalaryOverrideRow, "month" | "amount" | "notes">[], payments: { salaryMonth: string; amount: string }[]): SalaryMonthRow {
  const rule = rules.filter(rule => rule.effectiveMonth <= month).sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth))[0];
  const override = overrides.find(row => row.month === month);
  const expected = rule ? new D(override?.amount ?? rule.amount) : null;
  const paid = payments.filter(row => row.salaryMonth === month).reduce((sum, row) => sum.plus(row.amount), new D(0));
  const remaining = expected?.minus(paid) ?? null;
  return { month, defaultAmount: rule?.amount ?? null, expected: expected?.toFixed(3) ?? null, paid: paid.toFixed(3), remaining: remaining?.toFixed(3) ?? null,
    overridden: override?.amount != null, notes: override?.notes ?? null,
    status: expected === null ? "UNCONFIGURED" : remaining!.lte(0) ? "PAID" : paid.gt(0) ? "PARTIAL" : "UNPAID" };
}
