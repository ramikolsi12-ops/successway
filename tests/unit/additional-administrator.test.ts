import { Readable, Writable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), connect: vi.fn(), end: vi.fn(), hash: vi.fn(), hidden: vi.fn() }));
vi.mock("pg", () => ({ default: { Client: class { query = mocks.query; connect = mocks.connect; end = mocks.end; } } }));
vi.mock("@/lib/password", () => ({ hashPassword: mocks.hash }));
vi.mock("../../scripts/docker/init-admin.mjs", async importOriginal => ({
  ...await importOriginal<typeof import("../../scripts/docker/init-admin.mjs")>(), readHiddenSecret: mocks.hidden,
}));
import { createAdditionalAdministrator, createAdministratorAccount } from "../../scripts/docker/create-admin";

const connectionString = "postgresql://test:unused@127.0.0.1:5435/centre_formation_test";
const password = "Test-account-secret-2026!";
const details = { connectionString, identifier: " SECRETAIRE ", displayName: " Secrétaire ", password };
const args = ["--identifier", "SECRETAIRE", "--display-name", "Secrétaire"];
function output() {
  let value = "";
  const stream = new Writable({ write(chunk, _encoding, done) { value += chunk.toString(); done(); } });
  return { stream, text: () => value };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.connect.mockResolvedValue(undefined); mocks.end.mockResolvedValue(undefined); mocks.hash.mockResolvedValue("test-password-hash");
  mocks.query.mockImplementation(async (query: string) => ({ rows: query.includes("current_setting") ? [{ timezone: "Africa/Tunis" }]
    : query.includes("SELECT EXISTS") ? [{ present: true }] : [] }));
});

describe("Création serveur d’un compte avec tous les droits", () => {
  it("normalise l’identifiant et crée seulement le compte et son audit dans une transaction", async () => {
    const created = await createAdministratorAccount(details);
    expect(created).toMatchObject({ identifier: "secretaire", displayName: "Secrétaire" });
    expect(mocks.hash).toHaveBeenCalledWith(password);
    const insert = mocks.query.mock.calls.find(([sql]) => sql.startsWith('INSERT INTO "AdminUser"'))!;
    expect(insert[1]).toEqual([created.id, "secretaire", "Secrétaire", "test-password-hash"]);
    const audit = mocks.query.mock.calls.find(([sql]) => sql.startsWith('INSERT INTO "AuditLog"'))!;
    expect(audit[1][1]).toBe("CREATION_COMPTE_ADMIN"); expect(audit[1][3]).toBe(created.id);
    expect(JSON.parse(audit[1][5])).toMatchObject({ fullAccess: true, source: "server-cli" });
    expect(JSON.stringify(audit)).not.toContain(password); expect(JSON.stringify(audit)).not.toContain("test-password-hash");
    const sql = mocks.query.mock.calls.map(([sql]) => sql).join("\n");
    expect(sql).toContain("pg_advisory_xact_lock(73814421)"); expect(sql).not.toMatch(/UPDATE |DELETE |TRUNCATE|Classroom|AppSetting/);
    expect(mocks.query).toHaveBeenLastCalledWith("COMMIT"); expect(mocks.end).toHaveBeenCalledOnce();
  });

  it("refuse un doublon sans mise à jour du compte existant", async () => {
    const original = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (sql: string) => {
      if (sql.startsWith('INSERT INTO "AdminUser"')) throw Object.assign(new Error(password), { code: "23505" });
      return original(sql);
    });
    await expect(createAdministratorAccount(details)).rejects.toThrow("Cet identifiant existe déjà");
    expect(mocks.query).toHaveBeenLastCalledWith("ROLLBACK");
    expect(mocks.query.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO "AuditLog"'))).toBe(false);
  });

  it("annule la création si l’audit échoue et masque tout diagnostic sensible", async () => {
    const original = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (sql: string) => {
      if (sql.startsWith('INSERT INTO "AuditLog"')) throw new Error(`${connectionString} ${password}`);
      return original(sql);
    });
    await expect(createAdministratorAccount(details)).rejects.toThrow("La création du compte a échoué.");
    expect(mocks.query).toHaveBeenLastCalledWith("ROLLBACK");
    expect(mocks.query.mock.calls.some(([sql]) => sql === "COMMIT")).toBe(false);
  });

  it("refuse une première initialisation implicite", async () => {
    const original = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (sql: string) => sql.includes("SELECT EXISTS") ? { rows: [{ present: false }] } : original(sql));
    await expect(createAdministratorAccount(details)).rejects.toThrow("premier administrateur");
    expect(mocks.query).toHaveBeenLastCalledWith("ROLLBACK");
    expect(mocks.query.mock.calls.some(([sql]) => sql.startsWith("INSERT"))).toBe(false);
  });

  it("préserve le fuseau existant sans le changer", async () => {
    mocks.query.mockResolvedValue({ rows: [{ timezone: "UTC" }] });
    await expect(createAdministratorAccount(details)).rejects.toThrow("Africa/Tunis");
    expect(mocks.hash).not.toHaveBeenCalled(); expect(mocks.query).toHaveBeenCalledOnce();
  });

  it.each(["court", "x".repeat(257), "secret-avec\nretour", "secret-avec\0octet"])("refuse un secret invalide avant connexion %#", async invalid => {
    await expect(createAdministratorAccount({ ...details, password: invalid })).rejects.toThrow(/12 et 256/);
    expect(mocks.connect).not.toHaveBeenCalled();
  });
});

describe("Saisie et options de la commande de création", () => {
  it("lit le secret sur stdin uniquement sur demande explicite, sans l’afficher ni utiliser un secret d’environnement", async () => {
    const printed = output();
    const createAccount = vi.fn(async () => ({ id: "new", identifier: "secretaire", displayName: "Secrétaire" }));
    await createAdditionalAdministrator({ environment: { DATABASE_URL: connectionString, SEED_ADMIN_PASSWORD: "ignored-secret" }, arguments: [...args, "--stdin"],
      input: Readable.from([password + "\n"]), output: printed.stream, createAccount });
    expect(createAccount).toHaveBeenCalledWith({ ...details, identifier: "secretaire", displayName: "Secrétaire" });
    expect(printed.text()).toContain("Compte créé : secretaire"); expect(printed.text()).not.toContain(password);
  });

  it.each([[], ["--password", password], [...args, "--identifier", "autre"], [...args, "--stdin", "--stdin"], ["--identifier", "avec accent é"]].map(arguments_ => ({ arguments_ })))("refuse les options invalides avant la demande de secret %#", async ({ arguments_ }) => {
    const readPassword = vi.fn();
    await expect(createAdditionalAdministrator({ environment: { DATABASE_URL: connectionString }, arguments: arguments_, readPassword })).rejects.toThrow();
    expect(readPassword).not.toHaveBeenCalled(); expect(mocks.connect).not.toHaveBeenCalled();
  });

  it("refuse une cible invalide avant de lire le secret", async () => {
    const readPassword = vi.fn();
    await expect(createAdditionalAdministrator({ environment: { DATABASE_URL: "https://example.com" }, arguments: args, readPassword })).rejects.toThrow("DATABASE_URL");
    expect(readPassword).not.toHaveBeenCalled();
  });

  it("exige un terminal pour éviter une saisie non masquée involontaire", async () => {
    await expect(createAdditionalAdministrator({ environment: { DATABASE_URL: connectionString }, arguments: args, input: Readable.from([password]), output: output().stream })).rejects.toThrow("terminal interactif");
    expect(mocks.connect).not.toHaveBeenCalled();
  });

  it("demande confirmation en terminal et refuse deux mots de passe différents", async () => {
    mocks.hidden.mockResolvedValueOnce(password).mockResolvedValueOnce("Autre-secret-2026!");
    const createAccount = vi.fn();
    const input = Object.assign(Readable.from([]), { isTTY: true });
    const printed = Object.assign(output().stream, { isTTY: true });
    await expect(createAdditionalAdministrator({ environment: { DATABASE_URL: connectionString }, arguments: args, input, output: printed, createAccount })).rejects.toThrow("ne correspondent pas");
    expect(mocks.hidden).toHaveBeenCalledTimes(2); expect(createAccount).not.toHaveBeenCalled();
  });

  it("affiche l’aide sans base ni saisie de secret", async () => {
    const printed = output();
    await createAdditionalAdministrator({ environment: {}, arguments: ["--help"], output: printed.stream });
    expect(printed.text()).toContain("--identifier"); expect(mocks.connect).not.toHaveBeenCalled();
  });
});
