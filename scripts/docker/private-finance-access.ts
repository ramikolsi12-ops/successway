import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { identifierSchema } from "../../src/validations/auth";

const usage = 'Utilisez private-finance-access.ts --identifier IDENTIFIANT --confirm-identifier IDENTIFIANT --database-name BASE --grant (ou --revoke).';
export async function setPrivateFinanceAccess(options: { connectionString: string; identifier: string; confirmedIdentifier: string; databaseName: string; grant: boolean }) {
  const identifier = identifierSchema.parse(options.identifier);
  const target = new URL(options.connectionString);
  if (!["postgres:", "postgresql:"].includes(target.protocol) || !target.hostname || decodeURIComponent(target.pathname.slice(1)) !== options.databaseName || options.confirmedIdentifier !== identifier) throw new Error("La base et l’identifiant doivent être confirmés explicitement.");
  const client = new pg.Client({ connectionString: options.connectionString, connectionTimeoutMillis: 10000, statement_timeout: 15000, application_name: "successway-private-access" });
  let transaction = false;
  try {
    await client.connect();
    const timezone = await client.query("SELECT current_setting('TimeZone') AS timezone");
    if (timezone.rows[0]?.timezone !== "Africa/Tunis") throw new Error("Le fuseau de la base doit être Africa/Tunis.");
    await client.query("BEGIN"); transaction = true;
    await client.query("SELECT pg_advisory_xact_lock(736206)");
    const users = await client.query('SELECT id,active FROM "AdminUser" WHERE identifier=$1', [identifier]);
    const user = users.rows[0];
    if (!user || options.grant && !user.active) throw new Error("Compte introuvable ou inactif pour une attribution. Aucun compte existant ne sera modifié.");
    const grants = await client.query('SELECT active FROM "PrivateFinanceGrant" WHERE "adminId"=$1', [user.id]);
    const previous = grants.rows[0];
    if (previous?.active === options.grant) { await client.query("COMMIT"); transaction = false; return { changed: false }; }
    if (options.grant) {
      const other = await client.query('SELECT EXISTS(SELECT 1 FROM "PrivateFinanceGrant" WHERE active AND "adminId"<>$1) AS present', [user.id]);
      if (other.rows[0].present) throw new Error("Un autre compte possède déjà cet accès privé. Révoquez-le explicitement avant tout transfert.");
    }
    const commandId = randomUUID();
    await client.query("SELECT set_config('successway.private_command',$1,true)", [commandId]);
    await client.query('INSERT INTO "FinanceAudit" (id,"commandId",action,"entityType","entityId",reason,before,after) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)',
      [randomUUID(), commandId, options.grant ? "ACCES_ACCORDE" : "ACCES_REVOQUE", "PrivateFinanceGrant", user.id, "Autorisation privée explicite depuis l’outil serveur.", JSON.stringify(previous ?? null), JSON.stringify({ active: options.grant, identifier, source: "server-cli" })]);
    await client.query('INSERT INTO "PrivateFinanceGrant" ("adminId",active,"updatedAt") VALUES($1,$2,now()) ON CONFLICT("adminId") DO UPDATE SET active=excluded.active,"updatedAt"=excluded."updatedAt"', [user.id, options.grant]);
    await client.query("COMMIT"); transaction = false;
    return { changed: true };
  } finally {
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    await client.end().catch(() => {});
  }
}
async function main() {
  const args = process.argv.slice(2), values = new Map<string, string>();
  let grant: boolean | undefined;
  for (let i = 0; i < args.length; i++) {
    const option = args[i];
    if (["--grant", "--revoke"].includes(option) && grant === undefined) { grant = option === "--grant"; continue; }
    if (!["--identifier", "--confirm-identifier", "--database-name"].includes(option) || values.has(option) || !args[i + 1] || args[i + 1].startsWith("--")) throw new Error(usage);
    values.set(option, args[++i]);
  }
  if (grant === undefined || values.size !== 3 || !process.env.DATABASE_URL) throw new Error(usage);
  const result = await setPrivateFinanceAccess({ connectionString: process.env.DATABASE_URL, identifier: values.get("--identifier")!, confirmedIdentifier: values.get("--confirm-identifier")!, databaseName: values.get("--database-name")!, grant });
  console.log(result.changed ? "Autorisation privée enregistrée. Les comptes et droits existants sont conservés." : "Cette autorisation est déjà dans l’état demandé.");
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) void main().catch(() => {
  console.error("Autorisation non modifiée. Vérifiez les arguments, le compte actif, le propriétaire déjà autorisé, le fuseau Africa/Tunis et les migrations. " + usage);
  process.exitCode = 1;
});
