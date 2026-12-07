import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ admin: vi.fn(), create: vi.fn(), product: vi.fn(), rates: vi.fn(), category: vi.fn(), correct: vi.fn(), overview: vi.fn(), detail: vi.fn(), refresh: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/authorization", () => ({ currentAdministrator: mocks.admin }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));
vi.mock("@/services/buvette", () => ({ createBuvetteOperation: mocks.create, saveBuvetteProduct: mocks.product, saveCopyRates: mocks.rates, createBuvetteCategory: mocks.category, correctBuvetteOperation: mocks.correct }));
vi.mock("@/services/buvette-read", () => ({ buvetteOverview: mocks.overview, getBuvetteOperation: mocks.detail }));
import { POST } from "@/app/api/buvette/operations/route";
import { PATCH } from "@/app/api/buvette/operations/[id]/route";
import { GET } from "@/app/api/buvette/route";
import { BusinessError } from "@/lib/business-error";
const id = "12345678-1234-4234-8234-123456789abc";
const body = { kind: "CASH_IN", occurredAt: "2026-01-01T10:00:00+01:00", amount: "10.500", reason: "Apport du responsable", confirmed: true, idempotencyKey: id };
const request = (payload: unknown, origin = "http://localhost:3000") => new Request("http://localhost:3000/api/buvette/operations", { method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("NEXTAUTH_URL", "http://localhost:3000"); mocks.admin.mockResolvedValue({ id: "admin" }); mocks.create.mockResolvedValue({ id }); mocks.overview.mockResolvedValue({ currentCash: "0.000" }); mocks.correct.mockResolvedValue({ id }); });
describe("API buvette : mêmes droits et protections serveur", () => {
  it("refuse la consultation et la mutation sans session active", async () => {
    mocks.admin.mockResolvedValue(null);
    expect((await POST(request(body))).status).toBe(401); expect((await GET(new Request("http://localhost:3000/api/buvette"))).status).toBe(401);
    expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.overview).not.toHaveBeenCalled();
  });
  it("refuse les mutations provenant d’une autre origine", async () => {
    expect((await POST(request(body, "https://autre.example"))).status).toBe(403); expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each(["admin", "secretaire"])("enregistre l’identité réelle du compte %s avec les mêmes droits", async actor => {
    mocks.admin.mockResolvedValue({ id: actor });
    const response = await POST(request(body)); expect(response.status).toBe(201); expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ amount: "10.500" }), { id: actor }); expect(mocks.refresh).toHaveBeenCalledWith("/buvette", "layout");
  });
  it("refuse une identité injectée et les montants invalides avant toute écriture", async () => {
    expect((await POST(request({ ...body, recordedById: "victime" }))).status).toBe(400);
    expect((await POST(request({ ...body, amount: "-5" }))).status).toBe(400); expect(mocks.create).not.toHaveBeenCalled();
  });
  it("propage un refus de stock sans rafraîchir une écriture inexistante", async () => {
    mocks.create.mockRejectedValue(new BusinessError("Stock insuffisant", 409));
    const response = await POST(request(body)); expect(response.status).toBe(409); expect((await response.json()).message).toBe("Stock insuffisant"); expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it("impose confirmation et motif à l’annulation", async () => {
    const payload = { idempotencyKey: id, reason: "Annulation motivée", confirmed: true };
    const response = await PATCH(request(payload), { params: Promise.resolve({ id }) }); expect(response.status).toBe(200);
    expect(mocks.correct).toHaveBeenCalledWith(id, payload, { id: "admin" });
    expect((await PATCH(request({ ...payload, reason: "" }), { params: Promise.resolve({ id }) })).status).toBe(400);
  });
});
