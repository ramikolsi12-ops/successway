// Read-only evidence for a backup/restore rehearsal. Redirect output to a private file.
import pg from "pg";
import { createHash } from "node:crypto";

const tables = ["AdminUser", "LoginAttempt", "Teacher", "Classroom", "ProfessorRateAgreement", "RecurrenceSeries", "RecurrenceSchedule", "TeachingSession", "SessionCharge", "ProfessorPayment", "PaymentAllocation", "AuditLog", "AppSetting", "BuvetteCategory", "BuvetteProduct", "BuvetteCopyRate", "BuvetteCommand", "BuvetteOperation", "BuvetteOperationLine", "BuvetteStockLot", "BuvetteOperationRevision", "BuvetteStockMovement", "BuvetteCorrection", "BuvetteCashMovement"];
const privateTables = ["PrivateFinanceGrant", "FinanceContributor", "FinanceEntry", "FinanceSalaryRule", "FinanceSalaryOverride", "FinanceDebtConfiguration", "FinanceCommand", "FinanceAudit", "FinanceDebtReference", "FinanceDebtCorrection", "FinanceDebtDecision"];
async function main() {
  const args = process.argv.slice(2);
  const address = new URL(process.env.DATABASE_URL ?? "");
  if (args.length !== 2 || args[0] !== "--expected-database" || decodeURIComponent(address.pathname.slice(1)) !== args[1]) throw new Error("Confirmez le nom de la base avec --expected-database BASE.");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000, statement_timeout: 120000, application_name: "successway-integrity-readonly" });
  try {
    await client.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = { database: args[1], tables: {}, finance: {}, migrations: [], privateTables: {} };
    const presentPrivate = [];
    for (const table of privateTables) {
      const exists = (await client.query("SELECT to_regclass($1) IS NOT NULL AS present", ['public."' + table + '"'])).rows[0].present;
      if (exists) presentPrivate.push(table);
    }
    for (const table of [...tables, ...presentPrivate]) {
      // Identifiers come exclusively from the hardcoded whitelist, never from input.
      const rows = (await client.query('SELECT to_jsonb(t) AS row FROM "' + table + '" t ORDER BY to_jsonb(t)::text')).rows;
      const hash = createHash("sha256");
      for (const row of rows) hash.update(JSON.stringify(row.row) + "\n");
      result.tables[table] = { count: rows.length, sha256: hash.digest("hex") };
    }
    result.finance = (await client.query(`WITH current_operations AS (
      SELECT o.*,r.payload FROM "BuvetteOperation" o JOIN "BuvetteOperationRevision" r ON r."operationId"=o.id AND r.version=o.version WHERE o."voidedAt" IS NULL
    ) SELECT
      (SELECT round(COALESCE(sum(amount),0),3)::text FROM "SessionCharge" WHERE "voidedAt" IS NULL) AS charges,
      (SELECT round(COALESCE(sum(amount),0),3)::text FROM "ProfessorPayment" WHERE "voidedAt" IS NULL) AS receipts,
      (SELECT round(COALESCE(sum(amount),0),3)::text FROM "PaymentAllocation" WHERE "voidedAt" IS NULL) AS allocations,
      (SELECT round(COALESCE(sum(amount),0),3)::text FROM "BuvetteCashMovement") AS buvette_cash,
      (SELECT round(COALESCE(sum("remainingQuantity"),0),3)::text FROM "BuvetteStockLot") AS stock_quantity,
      (SELECT round(COALESCE(sum("remainingCost"),0),3)::text FROM "BuvetteStockLot") AS stock_cost,
      (SELECT round(COALESCE(sum(CASE WHEN kind IN ('SALE','COPY') THEN amount ELSE 0 END - COALESCE((payload->>'cogs')::numeric,0) - COALESCE((payload->>'retailLoss')::numeric,0) - CASE WHEN kind='EXPENSE' THEN amount ELSE 0 END),0)
        -COALESCE((SELECT sum(l.amount) FROM "BuvetteOperationLine" l JOIN current_operations o ON o.id=l."operationId" WHERE o.kind='PURCHASE' AND l."productKind"='CONSUMABLE'),0),3)::text FROM current_operations) AS buvette_net`)).rows[0];
    result.migrations = (await client.query('SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name')).rows;
    for (const table of privateTables) result.privateTables[table] = result.tables[table]?.count ?? null;
    await client.query("COMMIT");
    console.log(JSON.stringify(result, null, 2));
  } finally { await client.end().catch(() => {}); }
}
void main().catch(() => { console.error("Inventaire impossible. Vérifiez la base ciblée et le schéma; aucun changement n’a été demandé."); process.exitCode = 1; });
