export const financeSections = [
  { key: "", label: "Vue d’ensemble" }, { key: "centre", label: "Centre de formation" },
  { key: "logement", label: "Logement" }, { key: "agriculture", label: "Agriculture" },
  { key: "apports", label: "Apports personnels" }, { key: "dette", label: "Dette globale" },
] as const;
export type FinanceSection = typeof financeSections[number]["key"];
export type FinanceActivity = "CENTRE" | "HOUSING" | "AGRICULTURE";
export type FinanceEntryKind = "INCOME" | "EXPENSE" | "SALARY_PAYMENT" | "CONTRIBUTION" | "DEBT";
export type FinanceEntryRow = {
  id: string; kind: FinanceEntryKind; activity: FinanceActivity | null; amount: string; effectiveDate: string;
  reason: string; notes: string | null; personName: string | null; concernedMonth: string | null; salaryMonth: string | null;
  contributorId: string | null; contributorName: string | null; acknowledged: boolean; recordedByName: string;
  replacesId: string | null; replacementId: string | null; voidedAt: string | null; voidReason: string | null; createdAt: string;
};
export type FinanceFlow = {
  date: string; source: "RECEIPT" | "BUVETTE" | FinanceEntryKind;
  activity?: FinanceActivity; amount: string; revenue?: string; cost?: string; contributorId?: string;
};
export type FinanceSourceFamily = "RECEIPT" | "BUVETTE" | "ENTRY";
export type FinanceSourceLineage = {
  family: FinanceSourceFamily; rootId: string; currentId: string; originDate: string; originAt: string | null;
  recordedAt: string; label: string; flow: FinanceFlow | null;
  valuationChanges?: { operationId: string; version: number; causeRootId: string | null; netDelta: string; costDelta: string }[];
};
export type DebtReferenceSnapshot = {
  version: 1; capturedAt: string; excludedRoots: string[]; sourceDigest: string;
  sourceCounts: Record<FinanceSourceFamily, number>; historicalTotals: FinanceTotals;
  valuationCutoffs?: Record<string, number>;
};
export type DebtConfiguration = {
  id: string; versionId: string; mode: "LEGACY_DATE" | "INSTANT"; initialAmount: string;
  trackingStartDate: string; referenceAt: string | null; notes: string | null;
};
export type DebtParticipation = {
  family: FinanceSourceFamily; rootId: string; currentId: string; label: string; date: string; amount: string;
  status: "PENDING" | "HISTORICAL" | "INCLUDED"; decisionId: string | null; reason: string | null;
  historicalAdjustment: string;
};
export type FinanceTotals = {
  receipts: string; salaryPaid: string; centreExpenses: string; centreCosts: string; centre: string;
  buvette: string; buvetteRevenue: string; buvetteCosts: string; centreIncludingBuvette: string;
  housingIncome: string; housingExpenses: string; housing: string;
  agricultureIncome: string; agricultureExpenses: string; agriculture: string;
  net: string; contributions: string; newDebts: string; variation: string;
};
export type Coverage = {
  status: "CONFIGURATION_REQUIRED" | "NOT_STARTED" | "ACTIVE"; cutoff: string;
  initial: string | null; reference: string | null; cumulativeNet: string; cumulativeContributions: string; newDebts: string;
  totalContribution: string; signed: string | null; remaining: string | null; excess: string | null; percent: number | null;
};
export type SalaryRuleRow = { id: string; effectiveMonth: string; amount: string; notes: string | null; updatedAt: string };
export type SalaryOverrideRow = { id: string; month: string; amount: string | null; notes: string | null; updatedAt: string };
export type SalaryMonthRow = { month: string; defaultAmount: string | null; expected: string | null; paid: string; remaining: string | null; overridden: boolean; notes: string | null; status: "UNCONFIGURED" | "UNPAID" | "PARTIAL" | "PAID" };
export type FinanceContributorRow = { id: string; name: string; notes: string | null; active: boolean; updatedAt: string; period: string; cumulative: string; count: number; cumulativeCount: number };
export type FinanceOverview = {
  period: { from: string; to: string; effectiveTo: string; year: number }; today: string;
  mode: "GLOBAL" | "PERIOD";
  totals: FinanceTotals; cumulative: FinanceTotals; debtConfiguration: DebtConfiguration | null;
  referenceTotals: FinanceTotals | null; referenceContributors: { id: string; name: string; amount: string }[];
  debtHistory: { id: string; versionId: string; mode: "LEGACY_DATE" | "INSTANT"; initialAmount: string; originalAmount: string; referenceAt: string | null; trackingStartDate: string; reason: string; notes: string | null; adminName: string; corrections: { id: string; initialAmount: string; reason: string; createdAt: string; adminName: string }[] }[];
  debtParticipation: DebtParticipation[];
  coverage: Coverage; periodStartCoverage: Coverage; currentCoverage: Coverage;
  months: { month: string; totals: FinanceTotals; start: Coverage; end: Coverage }[];
  annual: { year: number; totals: FinanceTotals; closing: Coverage };
  entries: FinanceEntryRow[]; contributors: FinanceContributorRow[];
  salary: { rules: SalaryRuleRow[]; overrides: SalaryOverrideRow[]; months: SalaryMonthRow[]; payments: FinanceEntryRow[]; expected: string; paidForMonths: string; remainingForMonths: string };
  receipts: { id: string; date: string; amount: string; professor: string }[];
  buvetteOperations: { id: string; date: string; label: string; revenue: string; costs: string; net: string }[];
  professorRemaining: string; sourceIssues: string[];
  audit: { id: string; action: string; entityType: string; entityId: string; reason: string; before: unknown; after: unknown; adminName: string; createdAt: string }[];
};
