import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const names = ["AdminUser", "LoginAttempt", "Teacher", "Classroom", "ProfessorRateAgreement", "RecurrenceSeries", "RecurrenceSchedule", "TeachingSession", "SessionCharge", "ProfessorPayment", "PaymentAllocation", "AuditLog", "AppSetting", "BuvetteCategory", "BuvetteProduct", "BuvetteCopyRate", "BuvetteCommand", "BuvetteOperation", "BuvetteOperationLine", "BuvetteStockLot", "BuvetteOperationRevision", "BuvetteStockMovement", "BuvetteCorrection", "BuvetteCashMovement", "PrivateFinanceGrant", "FinanceContributor", "FinanceEntry", "FinanceSalaryRule", "FinanceSalaryOverride", "FinanceDebtConfiguration", "FinanceCommand", "FinanceAudit", "FinanceDebtReference", "FinanceDebtCorrection", "FinanceDebtDecision"];
const report = (count: number) => ({ tables: Object.fromEntries(names.slice(0, count).map(name => [name, { count: 2, sha256: "unchanged-values-and-relations" }])), finance: { charges: "200.001", receipts: "100.001", buvette_cash: "8.001", stock_quantity: "3.000", stock_cost: "5.000", buvette_net: "4.000" }, migrations: [{ migration_name: "previous", checksum: "unchanged-migration" }] });
function compare(before: ReturnType<typeof report>, after: ReturnType<typeof report>) {
  const directory = mkdtempSync(join(tmpdir(), "successway-integrity-unit-"));
  const first = join(directory, "before.json"), second = join(directory, "after.json");
  try {
    writeFileSync(first, JSON.stringify(before)); writeFileSync(second, JSON.stringify(after));
    try { return { ok: true, text: execFileSync(process.execPath, [resolve("scripts/docker/compare-finance-integrity.mjs"), first, second], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; }
    catch (error) { return { ok: false, text: String((error as { stderr?: unknown }).stderr) }; }
  } finally { for (const file of [first, second]) if (existsSync(file)) unlinkSync(file); rmdirSync(directory); }
}
describe("Preuve de conservation de toutes les tables déjà existantes", () => {
  it.each([24, 32, 35])("compare chaque table existante pour%d tables sans exiger de suppression des nouvelles", count => {
    expect(compare(report(count), report(35))).toMatchObject({ ok: true });
  });
  it.each(["AdminUser", "AuditLog", "PrivateFinanceGrant", "FinanceEntry", "FinanceDebtConfiguration", "FinanceSalaryRule", "FinanceAudit"])("refuse une différence même de valeurs seules dans%s", table => {
    const before = report(32), after = report(35); after.tables[table].sha256 = "changed";
    expect(compare(before, after)).toMatchObject({ ok: false });
  });
  it("refuse la perte d’une table privée, un solde modifié ou une migration historique réécrite", () => {
    const missing = report(35); delete missing.tables.FinanceEntry; expect(compare(report(32), missing).ok).toBe(false);
    const financial = report(35); financial.finance.buvette_net = "0.000"; expect(compare(report(32), financial).ok).toBe(false);
    const migration = report(35); migration.migrations[0].checksum = "changed"; expect(compare(report(32), migration).ok).toBe(false);
  });
  it("refuse de réutiliser un ancien rapport de 24 tables quand la base contient déjà la phase privée", () => {
    const oldFormat = report(24), after = report(35);
    oldFormat.migrations.push({ migration_name: "20261216001000_private_finance", checksum: "private-migration" });
    after.migrations.push(oldFormat.migrations[1]);
    expect(compare(oldFormat, after).ok).toBe(false);
    const missingReferences = report(32); missingReferences.migrations.push({ migration_name: "20261217001000_debt_references", checksum: "references-migration" });
    after.migrations.push(missingReferences.migrations[1]); expect(compare(missingReferences, after).ok).toBe(false);
  });
  it("n’introduit aucune commande destructive dans la nouvelle migration", () => {
    const sql = readFileSync("prisma/migrations/20261217001000_debt_references/migration.sql", "utf8");
    expect(sql).not.toMatch(/\b(DROP|TRUNCATE|DELETE\s+FROM|UPDATE\s+"|ALTER\s+TABLE)\b/i);
    expect(sql.match(/CREATE TABLE/g)).toHaveLength(3); expect(sql).toContain("BEGIN;"); expect(sql).toContain("COMMIT;");
  });
});
