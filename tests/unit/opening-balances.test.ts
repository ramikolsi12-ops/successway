import { beforeEach, describe, expect, it, vi } from "vitest";
import { openingBalanceSchema } from "@/validations/opening-balances";
import { tunisDate } from "@/lib/dates";
import { addDays } from "@/lib/scheduling";

const mocks = vi.hoisted(() => ({
  teacher: vi.fn(), payment: vi.fn(), opening: vi.fn(), create: vi.fn(), sessionCreate: vi.fn(),
  replay: vi.fn(), audit: vi.fn(), context: vi.fn(), read: vi.fn(), integrity: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/services/payments", () => ({
  financialTransaction: (operation: (tx: unknown) => Promise<unknown>) => operation({ teacher: { findUnique: mocks.teacher }, professorPayment: { findFirst: mocks.payment },
    sessionCharge: { findFirst: mocks.opening, create: mocks.create }, teachingSession: { create: mocks.sessionCreate } }),
  recordedCommand: mocks.replay, commandAudit: mocks.audit, auditContext: mocks.context,
}));
vi.mock("@/services/financial-state", () => ({ readFinancialState: mocks.read, assertFinancialIntegrity: mocks.integrity }));
import { createOpeningBalance } from "@/services/opening-balances";

const teacherId = "5db4482f-bcc5-43ba-bd3d-9d35ce3c0925";
const input = { amount: "200.000", openingDate: "2020-01-01", reason: "Ancienne dette confirmée", idempotencyKey: "344a286a-6d3c-46e1-9c08-685fef2ecbab", confirmed: true };
const actor = { id: "6b7f6095-b5f2-46e4-8992-3656add87ce7" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.teacher.mockResolvedValue({ id: teacherId }); mocks.payment.mockResolvedValue(null); mocks.opening.mockResolvedValue(null);
  mocks.replay.mockResolvedValue(null); mocks.create.mockResolvedValue({}); mocks.read.mockResolvedValue({ summary: () => ({ totalDue: "0.000", totalReceived: "0.000", remaining: "0.000" }) });
});

describe("Validation du solde initial", () => {
  it("normalise le montant et le motif sans accepter d’autres champs", () => {
    expect(openingBalanceSchema.parse({ ...input, amount: "200,125", reason: "  Dette ancienne  " })).toMatchObject({ amount: "200.125", reason: "Dette ancienne" });
    expect(openingBalanceSchema.safeParse({ ...input, sessionId: teacherId }).success).toBe(false);
    expect(openingBalanceSchema.safeParse({ ...input, confirmed: false }).success).toBe(false);
    expect(openingBalanceSchema.safeParse({ ...input, reason: "ab" }).success).toBe(false);
  });
  it.each(["0", "-1", "1.0001", "100000000000.000"])("refuse le montant %s", amount => {
    expect(openingBalanceSchema.safeParse({ ...input, amount }).success).toBe(false);
  });
  it("refuse une date future ou inexistante", () => {
    expect(openingBalanceSchema.safeParse({ ...input, openingDate: addDays(tunisDate().format("YYYY-MM-DD"), 1) }).success).toBe(false);
    expect(openingBalanceSchema.safeParse({ ...input, openingDate: "2026-02-30" }).success).toBe(false);
  });
});

describe("Création auditée d’une ancienne dette", () => {
  it("enregistre une charge autonome après son audit sans créer de séance ni de paiement", async () => {
    const result = await createOpeningBalance(teacherId, input, actor);
    expect(result.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), actor, expect.objectContaining({ action: "ENREGISTREMENT_SOLDE_INITIAL", entityType: "SessionCharge",
      entityId: result.id, key: input.idempotencyKey, reason: input.reason, after: expect.objectContaining({ teacherId, amount: "200.000", openingDate: "2020-01-01" }) }));
    expect(mocks.context).toHaveBeenCalledWith(expect.anything(), input.idempotencyKey);
    expect(mocks.create).toHaveBeenCalledWith({ data: expect.objectContaining({ id: result.id, teacherId, kind: "OPENING_BALANCE", amount: expect.anything(),
      sessionId: null, rateAgreementId: null, openingReason: input.reason, openingDate: new Date("2020-01-01T00:00:00Z") }) });
    expect(mocks.audit.mock.invocationCallOrder[0]).toBeLessThan(mocks.context.mock.invocationCallOrder[0]);
    expect(mocks.context.mock.invocationCallOrder[0]).toBeLessThan(mocks.create.mock.invocationCallOrder[0]);
    expect(mocks.sessionCreate).not.toHaveBeenCalled();
  });
  it("rejoue une demande identique avant de vérifier les paiements ajoutés depuis", async () => {
    mocks.replay.mockResolvedValue({ id: "opening-existing" }); mocks.payment.mockResolvedValue({ id: "new-payment" });
    expect(await createOpeningBalance(teacherId, input, actor)).toEqual({ id: "opening-existing" });
    expect(mocks.teacher).not.toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("refuse tout paiement déjà enregistré, y compris annulé, sans toucher à l’historique", async () => {
    mocks.payment.mockResolvedValue({ id: "old-payment", voidedAt: new Date() });
    await expect(createOpeningBalance(teacherId, input, actor)).rejects.toMatchObject({ status: 409 });
    expect(mocks.payment).toHaveBeenCalledWith({ where: { teacherId }, select: { id: true } });
    expect(mocks.audit).not.toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled();
  });
  it("refuse un second solde initial", async () => {
    mocks.opening.mockResolvedValue({ id: "existing-opening" });
    await expect(createOpeningBalance(teacherId, input, actor)).rejects.toThrow(/une seule fois/);
    expect(mocks.audit).not.toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled();
  });
  it("refuse un professeur absent sans commencer d’écriture financière", async () => {
    mocks.teacher.mockResolvedValue(null);
    await expect(createOpeningBalance(teacherId, input, actor)).rejects.toMatchObject({ status: 404 });
    expect(mocks.audit).not.toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled();
  });
});
