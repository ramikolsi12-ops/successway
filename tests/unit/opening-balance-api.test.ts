import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BusinessError } from "@/lib/business-error";
import { tunisDate } from "@/lib/dates";

const mocks = vi.hoisted(() => ({ admin: vi.fn(), create: vi.fn(), refresh: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/authorization", () => ({ currentAdministrator: mocks.admin }));
vi.mock("@/services/opening-balances", () => ({ createOpeningBalance: mocks.create }));
vi.mock("@/server/financial-views", () => ({ refreshFinancialViews: mocks.refresh }));
import { POST } from "@/app/api/professors/[id]/opening-balance/route";

const teacherId = "f6b08bb4-6f68-48ea-9e6d-b73cfa384934";
const context = { params: Promise.resolve({ id: teacherId }) };
const body = () => ({ amount: "200.000", openingDate: tunisDate().format("YYYY-MM-DD"), reason: "Ancien registre papier", idempotencyKey: "c759247e-b67f-4f8d-8e26-dc976d9df005", confirmed: true });
function request(origin: string | null = "http://203.0.113.10", fields = body()) {
  return new Request(`http://127.0.0.1:3000/api/professors/${teacherId}/opening-balance`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(fields) });
}
beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("NEXTAUTH_URL", "http://203.0.113.10");
  mocks.admin.mockResolvedValue({ id: "actor" }); mocks.create.mockResolvedValue({ id: "created" }); mocks.refresh.mockImplementation(async value => value);
});
afterEach(() => vi.unstubAllEnvs());

describe("API administrateur de reprise d’ancien impayé", () => {
  it("refuse une création anonyme sans exécuter le service", async () => {
    mocks.admin.mockResolvedValue(null);
    expect((await POST(request(), context)).status).toBe(401); expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each([null, "https://autre.example"])("refuse une origine absente ou étrangère : %s", async origin => {
    expect((await POST(request(origin), context)).status).toBe(403); expect(mocks.create).not.toHaveBeenCalled();
  });
  it("exige la confirmation explicite avant toute écriture", async () => {
    const response = await POST(request(undefined, { ...body(), confirmed: false }), context);
    expect(response.status).toBe(400); expect(mocks.create).not.toHaveBeenCalled();
  });
  it("enregistre via le service audité et rafraîchit les vues après réussite", async () => {
    const response = await POST(request(), context);
    expect(response.status).toBe(201); expect(await response.json()).toEqual({ id: "created" });
    expect(mocks.create).toHaveBeenCalledWith(teacherId, expect.objectContaining({ amount: "200.000", confirmed: true }), { id: "actor" });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
  it("transmet le conflit d’une reprise déjà enregistrée", async () => {
    mocks.create.mockRejectedValue(new BusinessError("Ce professeur possède déjà un solde initial.", 409));
    const response = await POST(request(), context); expect(response.status).toBe(409); expect((await response.json()).message).toContain("déjà");
  });
});
