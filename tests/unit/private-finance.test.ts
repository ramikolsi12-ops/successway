import { describe, expect, it } from "vitest";
import { debtCoverage, FinanceTimeline, salaryForMonth, summarizeFinance } from "@/lib/private-finance";
import type { FinanceFlow } from "@/types/private-finance";
import { financeDebtConfigSchema, financeEntrySchema, financeMonthSchema } from "@/validations/private-finance";
import { randomUUID } from "node:crypto";

const flow = (source: FinanceFlow["source"], amount: string, extra: Partial<FinanceFlow> = {}): FinanceFlow => ({ date: "2020-01-15", source, amount, ...extra });
const config = { initialAmount: "20000.000", trackingStartDate: "2020-01-01" };
const sample: FinanceFlow[] = [flow("RECEIPT", "3810"), flow("SALARY_PAYMENT", "500"), flow("EXPENSE", "310", { activity: "CENTRE" }), flow("BUVETTE", "2000"), flow("INCOME", "6000", { activity: "HOUSING" }), flow("EXPENSE", "1000", { activity: "HOUSING" }), flow("INCOME", "2000", { activity: "AGRICULTURE" }), flow("EXPENSE", "7000", { activity: "AGRICULTURE" }), flow("CONTRIBUTION", "1000"), flow("CONTRIBUTION", "2000")];
const coverage = (flows: FinanceFlow[], cutoff = "2020-12-31", initial = config) => debtCoverage(new FinanceTimeline(flows), initial, cutoff);
describe("Couverture automatique privée, exacte et sans double comptabilisation", () => {
  it("respecte l’exemple obligatoire : centre3000 + buvette2000 + logement5000 − agriculture5000, apports3000, reste12000", () => {
    expect(summarizeFinance(sample)).toMatchObject({ centre: "3000.000", centreCosts: "810.000", buvette: "2000.000", centreIncludingBuvette: "5000.000", housing: "5000.000", agriculture: "-5000.000", net: "5000.000", contributions: "3000.000" });
    expect(coverage(sample)).toMatchObject({ reference: "20000.000", totalContribution: "8000.000", signed: "-12000.000", remaining: "12000.000", excess: "0.000", percent: 40 });
  });
  it.each([
    ["EXPENSE", "2000", "14000.000", "0.000", "CENTRE"],
    ["RECEIPT", "15000", "0.000", "3000.000", undefined],
    ["CONTRIBUTION", "2000", "10000.000", "0.000", undefined],
    ["DEBT", "3000", "15000.000", "0.000", undefined],
  ] as const)("ajoute %s %s sans écrêter le résultat signé", (source, amount, remaining, excess, activity) => {
    expect(coverage([...sample, flow(source, amount, { date: "2020-02-01", activity })])).toMatchObject({ remaining, excess });
  });
  it("fait réapparaître1000 après excédent3000 puis perte4000", () => {
    expect(coverage([...sample, flow("RECEIPT", "15000"), flow("EXPENSE", "4000", { activity: "CENTRE" })])).toMatchObject({ remaining: "1000.000", excess: "0.000" });
  });
  it("autorise un reste supérieur à la référence après une perte", () => {
    expect(coverage([flow("EXPENSE", "5000", { activity: "AGRICULTURE" })])).toMatchObject({ remaining: "25000.000", percent: 0, cumulativeNet: "-5000.000" });
  });
  it("ne convertit ni un apport ni une nouvelle dette en revenu d’activité", () => {
    expect(summarizeFinance([flow("CONTRIBUTION", "1"), flow("DEBT", "2", { activity: "CENTRE" })])).toMatchObject({ net: "0.000", variation: "-1.000", contributions: "1.000", newDebts: "2.000" });
  });
  it("exclut les opérations avant le début du suivi, sans les retirer du bilan d’activité", () => {
    const timeline = new FinanceTimeline([flow("RECEIPT", "9000", { date: "2019-12-31" }), ...sample]);
    expect(timeline.through("2020-12-31").net).toBe("14000.000");
    expect(debtCoverage(timeline, config, "2020-01-31").remaining).toBe("12000.000");
  });
  it("garde des situations historiques distinctes et reporte le solde à travers les années", () => {
    const timeline = new FinanceTimeline([...sample, flow("RECEIPT", "1000", { date: "2021-02-01" })]);
    expect(debtCoverage(timeline, config, "2020-01-31").remaining).toBe("12000.000");
    expect(debtCoverage(timeline, config, "2021-01-31").remaining).toBe("12000.000");
    expect(debtCoverage(timeline, config, "2021-02-28").remaining).toBe("11000.000");
  });
  it("distingue une configuration absente d’une référence nulle", () => {
    const timeline = new FinanceTimeline(sample);
    expect(debtCoverage(timeline, null, "2020-01-31")).toMatchObject({ status: "CONFIGURATION_REQUIRED", remaining: null, percent: null });
    expect(debtCoverage(timeline, { ...config, initialAmount: "0.000" }, "2020-01-31")).toMatchObject({ status: "ACTIVE", remaining: "0.000", excess: "8000.000", percent: 100 });
    expect(coverage([], "2020-01-31", { ...config, initialAmount: "0.000" }).percent).toBe(100);
    expect(coverage([flow("EXPENSE", "1", { activity: "CENTRE" })], "2020-01-31", { ...config, initialAmount: "0.000" })).toMatchObject({ remaining: "1.000", percent: 0 });
  });
  it("annonce un suivi non commencé sans afficher une fausse couverture", () => {
    expect(coverage(sample, "2019-12-31")).toMatchObject({ status: "NOT_STARTED", remaining: null, signed: null });
  });
  it("garde trois décimales exactes et n’arrondit que le pourcentage visuel", () => {
    expect(summarizeFinance([flow("RECEIPT", "0.100"), flow("RECEIPT", "0.200"), flow("EXPENSE", "0.001", { activity: "CENTRE" })]).net).toBe("0.299");
    expect(coverage([flow("RECEIPT", "1")], "2020-12-31", { ...config, initialAmount: "3.000" }).percent).toBe(33.33);
  });
  it("les totaux mensuels s’additionnent aux flux annuels et la situation se reporte", () => {
    const timeline = new FinanceTimeline([...sample, flow("DEBT", "200", { date: "2020-02-01" }), flow("RECEIPT", "30", { date: "2020-02-01" })]);
    expect(timeline.between("2020-02-01", "2020-02-29")).toMatchObject({ net: "30.000", variation: "-170.000" });
    expect(timeline.between("2020-01-01", "2020-12-31")).toMatchObject({ net: "5030.000", variation: "7830.000" });
    expect(debtCoverage(timeline, config, "2020-02-29").signed).toBe("-12170.000");
    expect(timeline.between("2022-01-01", "2021-01-01").net).toBe("0.000");
  });
});

describe("Salaire prévu distinct des paiements et exceptions mensuelles", () => {
  const rules = [{ effectiveMonth: "2020-01", amount: "500.000" }, { effectiveMonth: "2020-04", amount: "600.000" }];
  const overrides = [{ month: "2020-02", amount: "450.000", notes: "Absence" }];
  it("ne prévoit rien avant le début configuré", () => { expect(salaryForMonth("2019-12", rules, [], [])).toMatchObject({ expected: null, status: "UNCONFIGURED" }); });
  it.each([["2020-01", "500.000"], ["2020-02", "450.000"], ["2020-03", "500.000"], ["2020-04", "600.000"]])("applique le défaut effectif et une exception uniquement au mois%s", (month, expected) => { expect(salaryForMonth(month, rules, overrides, []).expected).toBe(expected); });
  it("ne traite pas un salaire prévu comme un paiement", () => { expect(salaryForMonth("2020-01", rules, [], [])).toMatchObject({ paid: "0.000", remaining: "500.000", status: "UNPAID" }); });
  it("cumule les paiements partiels et affiche la complétion", () => {
    const payments = [{ salaryMonth: "2020-01", amount: "200.100" }];
    expect(salaryForMonth("2020-01", rules, [], payments)).toMatchObject({ paid: "200.100", remaining: "299.900", status: "PARTIAL" });
    expect(salaryForMonth("2020-01", rules, [], [...payments, { salaryMonth: "2020-01", amount: "299.900" }]).status).toBe("PAID");
  });
  it("restaure le défaut et conserve la note de la correction", () => { expect(salaryForMonth("2020-02", rules, [{ month: "2020-02", amount: null, notes: "Retour" }], [])).toMatchObject({ expected: "500.000", overridden: false, notes: "Retour" }); });
});

describe("Validation serveur des écritures privées", () => {
  const base = { kind: "INCOME", activity: "HOUSING", personName: "Résident", amount: "1.001", effectiveDate: "2020-01-01", reason: "Paiement", idempotencyKey: randomUUID() };
  it.each(["0", "-1", "NaN", "Infinity", "1.0001", "1e2", "100000000000", ""]) ("refuse le montant%s", amount => { expect(financeEntrySchema.safeParse({ ...base, amount }).success).toBe(false); });
  it("refuse les dates futures, dates invalides, personnes absentes et motifs vides", () => {
    for (const change of [{ effectiveDate: "2099-01-01" }, { effectiveDate: "2020-02-30" }, { personName: "" }, { reason: " " }]) expect(financeEntrySchema.safeParse({ ...base, ...change }).success).toBe(false);
  });
  it("refuse une injection de rôle ou de total calculé côté navigateur", () => { expect(financeEntrySchema.safeParse({ ...base, role: "admin", total: "999" }).success).toBe(false); });
  it("interdit les revenus manuels du centre et les apports non confirmés", () => {
    expect(financeEntrySchema.safeParse({ ...base, activity: "CENTRE" }).success).toBe(false);
    expect(financeEntrySchema.safeParse({ ...base, kind: "CONTRIBUTION", activity: null, contributorId: randomUUID() }).success).toBe(false);
    expect(financeEntrySchema.safeParse({ ...base, kind: "DEBT", acknowledged: false }).success).toBe(false);
  });
  it("accepte un montant à virgule et une dette restante nulle sans date fournie par le client", () => {
    expect(financeEntrySchema.parse({ ...base, amount: "1,001" }).amount).toBe("1.001");
    expect(financeDebtConfigSchema.safeParse({ action: "INITIALIZE", initialAmount: "0", previousId: null, reason: "Dette réelle actuelle", confirmed: true, idempotencyKey: randomUUID() }).success).toBe(true);
  });
  it.each(["2020-13", "2020-00", "2020-2", "1899-12", "2201-01"])("refuse le mois%s", month => { expect(financeMonthSchema.safeParse(month).success).toBe(false); });
});
