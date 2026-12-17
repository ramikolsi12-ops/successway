import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { excludedReferenceRoots, financeSourceKey, readDebtSnapshot, referenceFlows, type DebtDecision } from "@/lib/finance-debt-reference";
import { debtCoverage, emptyFinanceTotals, FinanceTimeline, summarizeFinance } from "@/lib/private-finance";
import { financeDebtConfigSchema, financeDebtDecisionSchema } from "@/validations/private-finance";
import type { DebtReferenceSnapshot, FinanceFlow, FinanceSourceLineage } from "@/types/private-finance";

const instant = "2026-12-17T13:30:00.123Z";
const source = (kind: FinanceFlow["source"], amount: string, extra: Partial<FinanceSourceLineage> = {}, flow: Partial<FinanceFlow> = {}): FinanceSourceLineage => ({
  family: kind === "RECEIPT" ? "RECEIPT" : kind === "BUVETTE" ? "BUVETTE" : "ENTRY", rootId: randomUUID(), currentId: randomUUID(),
  originDate: "2026-12-17", originAt: null, recordedAt: "2026-12-17T14:00:00.000Z", label: "Test", flow: { date: "2026-12-17", source: kind, amount, ...flow }, ...extra,
});
const snapshot = (sources: FinanceSourceLineage[] = []): DebtReferenceSnapshot => ({ version: 1, capturedAt: instant, excludedRoots: excludedReferenceRoots(sources, instant), sourceDigest: "unit-digest", sourceCounts: { RECEIPT: 0, ENTRY: 0, BUVETTE: 0 }, historicalTotals: summarizeFinance(sources.flatMap(row => row.flow ? [row.flow] : [])) });
const coverage = (sources: FinanceSourceLineage[], baseline = snapshot(), decisions: DebtDecision[] = [], initialAmount = "20000.000", cutoff = "2026-12-31") => debtCoverage(new FinanceTimeline(referenceFlows(sources, baseline, decisions, cutoff).flows), { initialAmount, trackingStartDate: "2026-12-17" }, cutoff);

describe("Référence exacte : anciennes familles, corrections et nouvelles variations", () => {
  it("initialise exactement 20000 malgré tous les anciens résultats et apports", () => {
    const old = [source("RECEIPT", "8000"), source("BUVETTE", "2000"), source("INCOME", "5000", {}, { activity: "HOUSING" }), source("EXPENSE", "3000", {}, { activity: "AGRICULTURE" }), source("CONTRIBUTION", "2000")];
    expect(snapshot(old).historicalTotals).toMatchObject({ net: "12000.000", contributions: "2000.000" });
    expect(coverage(old, snapshot(old))).toMatchObject({ remaining: "20000.000", totalContribution: "0.000", newDebts: "0.000", percent: 0, excess: "0.000" });
  });
  it("exclut les anciennes opérations du même jour et inclut les suivantes", () => {
    const before = [source("RECEIPT", "500", { recordedAt: "2026-12-17T08:00:00Z" }), source("EXPENSE", "300", { recordedAt: "2026-12-17T10:00:00Z" }, { activity: "AGRICULTURE" })];
    const after = [source("RECEIPT", "1000"), source("EXPENSE", "200", {}, { activity: "AGRICULTURE" })];
    expect(coverage([...before, ...after], snapshot(before))).toMatchObject({ remaining: "19200.000", cumulativeNet: "800.000" });
  });
  it("reprend l’exemple 12000 puis la dépense agricole supplémentaire 17000 sans nouvelle dette", () => {
    const rows = [source("RECEIPT", "3000"), source("BUVETTE", "2000"), source("INCOME", "5000", {}, { activity: "HOUSING" }), source("EXPENSE", "5000", {}, { activity: "AGRICULTURE" }), source("CONTRIBUTION", "1000"), source("CONTRIBUTION", "2000")];
    expect(coverage(rows)).toMatchObject({ remaining: "12000.000", totalContribution: "8000.000", percent: 40, cumulativeNet: "5000.000" });
    expect(coverage([...rows, source("EXPENSE", "5000", {}, { activity: "AGRICULTURE" })])).toMatchObject({ remaining: "17000.000", newDebts: "0.000" });
  });
  it.each(["RECEIPT", "BUVETTE", "INCOME"] as const)("ne réintègre pas une ancienne correction %s", kind => {
    const original = source(kind, "1000", {}, { activity: kind === "INCOME" ? "HOUSING" : undefined });
    const corrected = { ...original, currentId: randomUUID(), recordedAt: "2026-12-17T15:00:00Z", flow: { ...original.flow!, amount: "800" } };
    expect(coverage([corrected], snapshot([original])).remaining).toBe("20000.000");
    expect(coverage([{ ...corrected, flow: null }], snapshot([original])).remaining).toBe("20000.000");
  });
  it("remplace le montant d’une nouvelle opération sans le doubler, puis retire l’annulation", () => {
    const row = source("RECEIPT", "1000");
    expect(coverage([row]).remaining).toBe("19000.000");
    expect(coverage([{ ...row, currentId: randomUUID(), flow: { ...row.flow!, amount: "800" } }]).remaining).toBe("19200.000");
    expect(coverage([{ ...row, flow: null }]).remaining).toBe("20000.000");
  });
  it("ne décide pas à partir du seul createdAt : un écrivain en attente appartient à un seul côté", () => {
    const waiting = source("RECEIPT", "100", { recordedAt: "2026-12-17T12:00:00Z" });
    expect(coverage([waiting]).remaining).toBe("19900.000");
    expect(coverage([waiting], snapshot([waiting])).remaining).toBe("20000.000");
  });
  it("neutralise une réévaluation FIFO due à un ancien stock, sans modifier le profit historique", () => {
    const stock = source("BUVETTE", "0", { originAt: "2026-12-16T10:00:00Z", originDate: "2026-12-16" });
    const sold = source("BUVETTE", "80", { originAt: "2026-12-17T14:00:00Z" }, { revenue: "100", cost: "20" });
    sold.valuationChanges = [{ operationId: sold.rootId, version: 2, causeRootId: stock.rootId, netDelta: "-10", costDelta: "10" }];
    const baseline = snapshot([stock]);
    expect(coverage([stock, sold], baseline).cumulativeNet).toBe("90.000");
    expect(summarizeFinance([sold.flow!]).buvette).toBe("80.000");
    expect(referenceFlows([stock, sold], baseline).participation[0].historicalAdjustment).toBe("10.000");
    const corrected = { ...sold, currentId: randomUUID(), flow: { ...sold.flow!, amount: "60", revenue: "80" } };
    expect(coverage([stock, corrected], baseline).cumulativeNet).toBe("70.000");
    expect(coverage([stock, { ...corrected, flow: null }], baseline).cumulativeNet).toBe("0.000");
    const futureSale = source("BUVETTE", "80", { originAt: "2026-12-17T15:00:00Z" }, { revenue: "100", cost: "20" });
    expect(coverage([stock, sold, futureSale], baseline).cumulativeNet).toBe("170.000");
  });
  it("garde les réévaluations dues à une nouvelle opération participante", () => {
    const purchase = source("BUVETTE", "0", { originAt: "2026-12-17T14:00:00Z" });
    const sold = source("BUVETTE", "80", { originAt: "2026-12-17T15:00:00Z" });
    sold.valuationChanges = [{ operationId: sold.rootId, version: 2, causeRootId: purchase.rootId, netDelta: "-10", costDelta: "10" }];
    expect(coverage([purchase, sold]).cumulativeNet).toBe("80.000");
  });
  it("un stock antidaté exige une décision avant de modifier la couverture de ventes déjà comptées", () => {
    const stock = source("BUVETTE", "0", { originAt: "2026-12-16T10:00:00Z", originDate: "2026-12-16" });
    const sold = source("BUVETTE", "80", { originAt: "2026-12-17T15:00:00Z" });
    sold.valuationChanges = [{ operationId: sold.rootId, version: 2, causeRootId: stock.rootId, netDelta: "-10", costDelta: "10" }];
    expect(coverage([stock, sold]).cumulativeNet).toBe("90.000");
    expect(coverage([stock, sold], snapshot(), [{ id: randomUUID(), family: "BUVETTE", rootId: stock.rootId, included: true, reason: "Variation réelle reconnue", decidedAt: "2026-12-17T16:00:00Z" }]).cumulativeNet).toBe("80.000");
  });
  it("bloque un delta FIFO sans cause traçable au lieu de produire une couverture inventée", () => {
    const row = source("BUVETTE", "80"); row.valuationChanges = [{ operationId: row.rootId, version: 2, causeRootId: null, netDelta: "-1", costDelta: "1" }];
    expect(() => coverage([row])).toThrow(/rapprochement/);
    expect(coverage([row], snapshot([row])).remaining).toBe("20000.000");
  });
  it("signale un horodatage de buvette antérieur le même jour même si la saisie est nouvelle", () => {
    const row = source("BUVETTE", "50", { originAt: "2026-12-17T12:00:00Z" });
    expect(referenceFlows([row], snapshot()).participation[0].status).toBe("PENDING");
    expect(coverage([row]).remaining).toBe("20000.000");
    expect(coverage([{ ...row, originAt: "2026-12-17T13:30:00.124Z" }]).remaining).toBe("19950.000");
  });
  it("exclut l’antidaté sans décision et conserve la justification historique", () => {
    const row = source("EXPENSE", "500", { originDate: "2026-12-16" }, { activity: "AGRICULTURE" });
    const choice = { id: randomUUID(), family: row.family, rootId: row.rootId, included: false, reason: "Déjà compris dans le montant déclaré", decidedAt: "2026-12-18T09:00:00Z" };
    expect(referenceFlows([row], snapshot()).participation[0].status).toBe("PENDING");
    expect(referenceFlows([row], snapshot(), [choice]).participation[0]).toMatchObject({ status: "HISTORICAL", reason: choice.reason });
    expect(coverage([row], snapshot(), [choice]).remaining).toBe("20000.000");
  });
  it("permet de qualifier comme historique une reprise papier du même jour", () => {
    const row = source("RECEIPT", "700");
    const choice = { id: randomUUID(), family: row.family, rootId: row.rootId, included: false, reason: "Ancien encaissement du matin saisi sur papier", decidedAt: "2026-12-17T16:00:00Z" };
    expect(coverage([row]).remaining).toBe("19300.000");
    expect(coverage([row], snapshot(), [choice]).remaining).toBe("20000.000");
    expect(referenceFlows([row], snapshot(), [choice]).participation[0].status).toBe("HISTORICAL");
  });
  it("prend une décision réelle une seule fois à sa date et suit ensuite les corrections", () => {
    const row = source("EXPENSE", "300", { originDate: "2026-12-16" }, { activity: "HOUSING" });
    const choice = { id: randomUUID(), family: row.family, rootId: row.rootId, included: true, reason: "Remboursement réel depuis la référence", decidedAt: "2026-12-18T09:00:00Z" };
    expect(coverage([row], snapshot(), [choice], "20000", "2026-12-17").remaining).toBe("20000.000");
    expect(coverage([row], snapshot(), [choice]).remaining).toBe("20300.000");
    expect(coverage([{ ...row, currentId: randomUUID(), flow: { ...row.flow!, amount: "200" } }], snapshot(), [choice]).remaining).toBe("20200.000");
    expect(coverage([row], snapshot([row]), [choice]).remaining).toBe("20000.000");
  });
  it("corrige le montant sans perdre les variations et redéfinit sans effacer les sources", () => {
    const rows = [source("RECEIPT", "8000")], old = snapshot();
    expect(coverage(rows, old).remaining).toBe("12000.000");
    expect(coverage(rows, old, [], "22000").remaining).toBe("14000.000");
    expect(coverage(rows, snapshot(rows), [], "18000")).toMatchObject({ remaining: "18000.000", totalContribution: "0.000", percent: 0 });
    expect(summarizeFinance(rows.map(row => row.flow!)).receipts).toBe("8000.000");
  });
  it("reporte les pertes et excédents à travers les mois et années", () => {
    const amounts = ["5000", "3000", "-5000", "7000", "12000"], dates = ["2026-12-18", "2027-01-12", "2027-02-12", "2027-03-12", "2027-04-12"];
    const rows = amounts.map((value, i) => source(value.startsWith("-") ? "EXPENSE" : "RECEIPT", value.replace("-", ""), { originDate: dates[i] }, { date: dates[i], activity: value.startsWith("-") ? "AGRICULTURE" : undefined }));
    expect(dates.map(date => coverage(rows, snapshot(), [], "20000", date).remaining)).toEqual(["15000.000", "12000.000", "17000.000", "10000.000", "0.000"]);
    expect(coverage(rows, snapshot(), [], "20000", "2027-04-30").excess).toBe("2000.000");
    expect(coverage([...rows, source("EXPENSE", "3000", { originDate: "2027-05-01" }, { date: "2027-05-01", activity: "AGRICULTURE" })], snapshot(), [], "20000", "2027-05-31")).toMatchObject({ remaining: "1000.000", excess: "0.000" });
  });
  it("gère zéro, les pertes et les nouvelles dettes aux trois décimales", () => {
    expect(coverage([], snapshot(), [], "0")).toMatchObject({ remaining: "0.000", excess: "0.000", percent: 100 });
    expect(coverage([source("EXPENSE", "0.001", {}, { activity: "AGRICULTURE" })], snapshot(), [], "0")).toMatchObject({ remaining: "0.001", percent: 0 });
    expect(coverage([source("DEBT", "3000.001")])).toMatchObject({ remaining: "23000.001", newDebts: "3000.001", cumulativeNet: "0.000" });
  });
  it("ne fige pas une opération future comme si elle avait déjà été réalisée", () => {
    const future = source("RECEIPT", "5", { originDate: "2027-01-01", flow: null });
    expect(snapshot([future]).excludedRoots).not.toContain(financeSourceKey(future.family, future.rootId));
    expect(referenceFlows([future], snapshot([future])).flows).toHaveLength(0);
  });
  it.each([null, {}, { version: 2 }, { version: 1, excludedRoots: [4], capturedAt: instant }])("refuse une référence illisible sans afficher un faux zéro", value => { expect(() => readDebtSnapshot(value)).toThrow(); });
});

describe("Validation des actions de référence et décisions explicites", () => {
  const base = { action: "INITIALIZE", initialAmount: "20000", previousId: null, reason: "Situation réelle", confirmed: true, idempotencyKey: randomUUID() };
  it.each(["INITIALIZE", "CORRECT", "REDEFINE"])("accepte uniquement une action explicite %s", action => { expect(financeDebtConfigSchema.safeParse({ ...base, action }).success).toBe(true); });
  it.each([{ confirmed: false }, { reason: "" }, { referenceAt: instant }, { trackingStartDate: "2020-01-01" }, { action: "UNKNOWN" }, { initialAmount: "-1" }])("refuse une initialisation ambiguë ou pilotée par le client", extra => { expect(financeDebtConfigSchema.safeParse({ ...base, ...extra }).success).toBe(false); });
  it("exige un choix, une justification et une confirmation pour un antidaté", () => {
    const choice = { referenceId: randomUUID(), family: "ENTRY", rootId: randomUUID(), currentId: randomUUID(), expectedAmount: "1.000", previousDecisionId: null, reason: "Mouvement réel", confirmed: true, idempotencyKey: randomUUID() };
    expect(financeDebtDecisionSchema.safeParse(choice).success).toBe(false);
    expect(financeDebtDecisionSchema.safeParse({ ...choice, included: true }).success).toBe(true);
    expect(financeDebtDecisionSchema.safeParse({ ...choice, included: false, reason: "" }).success).toBe(false);
    expect(emptyFinanceTotals().net).toBe("0.000");
  });
});
