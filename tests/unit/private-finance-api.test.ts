import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ admin: vi.fn(), grant: vi.fn(), overview: vi.fn(), entry: vi.fn(), contributor: vi.fn(), salaryRule: vi.fn(), salaryOverride: vi.fn(), debt: vi.fn(), decision: vi.fn(), void: vi.fn(), notFound: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/authorization", () => ({ currentAdministrator: mocks.admin, requireAdministrator: mocks.admin }));
vi.mock("@/server/db", () => ({ db: { privateFinanceGrant: { findUnique: mocks.grant } } }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/services/private-finance-read", () => ({ privateFinanceOverview: mocks.overview }));
vi.mock("@/services/private-finance", () => ({ saveFinanceEntry: mocks.entry, saveFinanceContributor: mocks.contributor, saveFinanceSalaryRule: mocks.salaryRule, saveFinanceSalaryOverride: mocks.salaryOverride, saveFinanceDebtConfiguration: mocks.debt, saveFinanceDebtDecision: mocks.decision, voidFinanceEntry: mocks.void }));
import { GET } from "@/app/api/gestion-financiere/route";
import { POST } from "@/app/api/gestion-financiere/[resource]/route";
import { PATCH, DELETE } from "@/app/api/gestion-financiere/[resource]/[id]/route";
import { hasPrivateFinanceAccess, requirePrivateFinance } from "@/server/private-finance-access";
import { BusinessError } from "@/lib/business-error";

const id = "1b14f912-5d06-45fa-9a6b-50984baf75fb", key = "2b14f912-5d06-45fa-9a6b-50984baf75fb";
const context = (resource = "ecritures") => ({ params: Promise.resolve({ resource, id }) });
function request(method = "GET", input?: unknown, origin = "http://localhost:3000") { return new Request("http://localhost:3000/api/gestion-financiere?role=owner&adminId=forged", { method, headers: { origin, "Content-Type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) }); }
const entry = { kind: "EXPENSE", activity: "CENTRE", amount: "12.001", effectiveDate: "2020-01-01", reason: "Électricité", idempotencyKey: key };
beforeEach(() => {
  vi.clearAllMocks(); process.env.NEXTAUTH_URL = "http://localhost:3000";
  mocks.admin.mockResolvedValue({ id }); mocks.grant.mockResolvedValue({ active: true, admin: { active: true } });
  mocks.overview.mockResolvedValue({ private: "private-result" }); mocks.entry.mockResolvedValue({ id }); mocks.contributor.mockResolvedValue({ id }); mocks.void.mockResolvedValue({ id });
});
describe("Confidentialité de chaque API financière privée", () => {
  it("refuse un visiteur avant toute lecture de capacité ou de bilan", async () => {
    mocks.admin.mockResolvedValue(null);
    const response = await GET(request()); expect(response.status).toBe(401); expect(mocks.grant).not.toHaveBeenCalled(); expect(mocks.overview).not.toHaveBeenCalled();
  });
  it.each(["GET", "POST", "PATCH", "DELETE"])("refuse la secrétaire pour%s, y compris les paramètres de rôle falsifiés", async method => {
    mocks.grant.mockResolvedValue(null);
    const response = method === "GET" ? await GET(request()) : method === "POST" ? await POST(request(method, entry), context()) : method === "PATCH" ? await PATCH(request(method, entry), context()) : await DELETE(request(method, { idempotencyKey: key, reason: "Motif", confirmed: true }), context());
    expect(response.status).toBe(403); expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.grant.mock.calls[0][0].where).toEqual({ adminId: id }); expect(mocks.overview).not.toHaveBeenCalled(); expect(mocks.entry).not.toHaveBeenCalled(); expect(mocks.void).not.toHaveBeenCalled();
    expect(JSON.stringify(await response.json())).not.toContain("private-result");
  });
  it.each(["contributeurs", "salaire-defaut", "salaire-exception", "configuration-dette", "decision-dette", "unknown"])("vérifie la capacité avant de traiter%s", async resource => {
    mocks.grant.mockResolvedValue({ active: false, admin: { active: true } }); expect((await POST(request("POST", {}), context(resource))).status).toBe(403);
    expect(mocks.contributor).not.toHaveBeenCalled(); expect(mocks.salaryRule).not.toHaveBeenCalled(); expect(mocks.salaryOverride).not.toHaveBeenCalled(); expect(mocks.debt).not.toHaveBeenCalled(); expect(mocks.decision).not.toHaveBeenCalled();
  });
  it("revérifie la capacité à chaque lecture, sans cache partagé", async () => {
    expect((await GET(request())).status).toBe(200);
    mocks.grant.mockResolvedValue({ active: false, admin: { active: true } });
    expect((await GET(request())).status).toBe(403); expect(mocks.grant).toHaveBeenCalledTimes(2); expect(mocks.overview).toHaveBeenCalledTimes(1);
  });
  it("n’accorde pas l’accès à un compte inactif même si sa capacité existe", async () => {
    mocks.grant.mockResolvedValue({ active: true, admin: { active: false } }); expect(await hasPrivateFinanceAccess(id)).toBe(false); expect((await GET(request())).status).toBe(403);
  });
  it("masque les pages privées lorsqu’une capacité manque", async () => {
    mocks.grant.mockResolvedValue(null); mocks.notFound.mockImplementation(() => { throw new Error("NOT_FOUND"); });
    await expect(requirePrivateFinance()).rejects.toThrow("NOT_FOUND");
  });
  it("refuse une écriture intersite et un corps malformé", async () => {
    expect((await POST(request("POST", entry, "https://autre.example"), context())).status).toBe(403);
    expect((await POST(request("POST", { ...entry, amount: "-1" }), context())).status).toBe(400); expect(mocks.entry).not.toHaveBeenCalled();
  });
  it("ne permet pas la suppression d’un contributeur ni d’une configuration", async () => {
    expect((await DELETE(request("DELETE", {}), context("contributeurs"))).status).toBe(405); expect(mocks.void).not.toHaveBeenCalled();
  });
  it("conserve une réponse privée non cacheable pour le propriétaire", async () => {
    const response = await GET(request()); expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("private, no-store"); expect((await response.json()).private).toBe("private-result");
  });
  it("ne révèle aucune erreur interne ou valeur sensible", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.overview.mockRejectedValue(new Error("secret-test-value postgres://sensitive"));
    const response = await GET(request()); expect(response.status).toBe(500); expect(JSON.stringify(await response.json())).not.toContain("secret-test-value"); expect(JSON.stringify(spy.mock.calls)).not.toContain("secret-test-value"); spy.mockRestore();
  });
  it("relaie les conflits métiers sans les transformer en bilan nul", async () => {
    mocks.overview.mockRejectedValue(new BusinessError("Rapprochement nécessaire", 409));
    const response = await GET(request()); expect(response.status).toBe(409); expect((await response.json()).message).toBe("Rapprochement nécessaire");
  });
});
