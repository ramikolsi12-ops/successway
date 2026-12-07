import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import type { Readable, Writable } from "node:stream";
import pg from "pg";
import { hashPassword } from "../../src/lib/password";
import { identifierSchema } from "../../src/validations/auth";
import { readHiddenSecret, readSecretFromStdin } from "./init-admin.mjs";

class ProvisioningError extends Error {}
const usage = 'Utilisez create-admin.ts --identifier secretaire --display-name "Secrétaire" [--stdin]. Aucun mot de passe ne doit figurer dans la commande.';
const passwordMessage = "Le mot de passe doit contenir entre 12 et 256 caractères, sans retour à la ligne.";

function validateConnection(connectionString: string | undefined): string {
  let address: URL;
  try { address = new URL(connectionString ?? ""); }
  catch { throw new ProvisioningError("DATABASE_URL doit désigner la base PostgreSQL cible."); }
  if (!["postgres:", "postgresql:"].includes(address.protocol) || !address.hostname || address.pathname.length <= 1) {
    throw new ProvisioningError("DATABASE_URL doit désigner la base PostgreSQL cible.");
  }
  return connectionString!;
}

function validateDetails(identifier: string, displayName: string) {
  const parsed = identifierSchema.safeParse(identifier);
  if (!parsed.success) throw new ProvisioningError("Identifiant invalide : utilisez 3 à 100 lettres sans accents, chiffres, points ou tirets.");
  const name = displayName.trim();
  if (!name || name.length > 150 || [...name].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
    throw new ProvisioningError("Le nom affiché doit contenir entre 1 et 150 caractères, sans caractère de contrôle.");
  }
  return { identifier: parsed.data, displayName: name };
}

function validatePassword(password: string) {
  if (password.length < 12 || password.length > 256 || /[\0\r\n]/.test(password)) throw new ProvisioningError(passwordMessage);
  return password;
}

type AccountInput = { connectionString: string; identifier: string; displayName: string; password: string };
type Account = { id: string; identifier: string; displayName: string };

/** Explicit server operation: insert one account and its audit, never seed or update existing rows. */
export async function createAdministratorAccount(input: AccountInput): Promise<Account> {
  const connectionString = validateConnection(input.connectionString);
  const details = validateDetails(input.identifier, input.displayName);
  validatePassword(input.password);
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10000, statement_timeout: 15000,
    application_name: "centre-creation-compte" });
  let transaction = false;
  try {
    await client.connect();
    const timezone = await client.query("SELECT current_setting('TimeZone') AS timezone");
    if (timezone.rows[0]?.timezone !== "Africa/Tunis") throw new ProvisioningError("Le fuseau de la base doit rester Africa/Tunis avant la création du compte.");
    const passwordHash = await hashPassword(input.password);
    await client.query("BEGIN"); transaction = true;
    await client.query("SELECT pg_advisory_xact_lock(73814421)");
    const administrator = await client.query('SELECT EXISTS (SELECT 1 FROM "AdminUser" WHERE active) AS present');
    if (!administrator.rows[0]?.present) throw new ProvisioningError("Initialisez d’abord le premier administrateur avec init-admin.mjs.");
    const id = randomUUID();
    await client.query('INSERT INTO "AdminUser" (id,identifier,"displayName","passwordHash","updatedAt") VALUES ($1,$2,$3,$4,now())',
      [id, details.identifier, details.displayName, passwordHash]);
    await client.query('INSERT INTO "AuditLog" (id,action,"entityType","entityId",reason,after) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
      [randomUUID(), "CREATION_COMPTE_ADMIN", "AdminUser", id, "Création explicite d’un compte avec tous les droits depuis l’outil serveur.",
        JSON.stringify({ ...details, fullAccess: true, source: "server-cli" })]);
    await client.query("COMMIT"); transaction = false;
    return { id, ...details };
  } catch (error) {
    if (transaction) await client.query("ROLLBACK").catch(() => {});
    if (error instanceof ProvisioningError) throw error;
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      throw new ProvisioningError("Cet identifiant existe déjà. Aucun compte ni mot de passe existant n’a été modifié.");
    }
    throw new ProvisioningError("La création du compte a échoué. Vérifiez la disponibilité de la base et ses migrations avant de réessayer.");
  } finally { await client.end().catch(() => {}); }
}

function parseArguments(arguments_: string[]) {
  const values = new Map<string, string>();
  let stdin = false;
  for (let index = 0; index < arguments_.length; index++) {
    const option = arguments_[index];
    if (option === "--stdin" && !stdin) { stdin = true; continue; }
    if (!["--identifier", "--display-name"].includes(option) || values.has(option)) throw new ProvisioningError(usage);
    const value = arguments_[++index];
    if (!value || value.startsWith("--")) throw new ProvisioningError(usage);
    values.set(option, value);
  }
  if (!values.has("--identifier")) throw new ProvisioningError(usage);
  return { ...validateDetails(values.get("--identifier")!, values.get("--display-name") ?? values.get("--identifier")!), stdin };
}

export async function createAdditionalAdministrator(options: {
  environment?: Record<string, string | undefined>;
  arguments?: string[];
  input?: Readable & { isTTY?: boolean };
  output?: Writable & { isTTY?: boolean };
  readPassword?: () => Promise<string>;
  createAccount?: typeof createAdministratorAccount;
} = {}) {
  const output = options.output ?? process.stdout;
  const arguments_ = options.arguments ?? [];
  if (arguments_.length === 1 && arguments_[0] === "--help") { output.write(`${usage}\n`); return; }
  const { identifier, displayName, stdin } = parseArguments(arguments_);
  const connectionString = validateConnection((options.environment ?? process.env).DATABASE_URL);
  const input = options.input ?? process.stdin;
  let password = "";
  try {
    if (options.readPassword) password = validatePassword(await options.readPassword());
    else if (stdin) password = await readSecretFromStdin(input);
    else if (input.isTTY && output.isTTY) {
      password = validatePassword(await readHiddenSecret(input as NodeJS.ReadStream, output as NodeJS.WriteStream, "Mot de passe du nouveau compte (saisie masquée) : "));
      const confirmation = await readHiddenSecret(input as NodeJS.ReadStream, output as NodeJS.WriteStream, "Confirmez le mot de passe (saisie masquée) : ");
      if (password !== confirmation) throw new ProvisioningError("Les deux mots de passe ne correspondent pas.");
    } else throw new ProvisioningError("Un terminal interactif est requis. Sinon, fournissez le secret sur stdin avec --stdin depuis une saisie masquée.");
    const account = await (options.createAccount ?? createAdministratorAccount)({ connectionString, identifier, displayName, password });
    output.write(`Compte créé : ${account.identifier} (${account.displayName}). Ce compte possède tous les droits de l’application.\n`);
    return account;
  } finally { password = ""; }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  createAdditionalAdministrator({ arguments: process.argv.slice(2) }).catch(error => {
    // Never print PostgreSQL diagnostics, query arguments, hashes or connection strings.
    console.error(error instanceof ProvisioningError ? error.message : "La création du compte a échoué. Aucun détail sensible n’est affiché.");
    process.exitCode = 1;
  });
}
