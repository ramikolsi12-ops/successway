import { describe, expect, it } from "vitest";
import { allocateFifo, type FifoCharge, type FifoPayment } from "@/lib/fifo";
import { summarizeFinance } from "@/lib/finance";

const opening: FifoCharge = { id: "opening", kind: "OPENING_BALANCE", amount: "200.000", startAt: "2026-11-28T00:00:00.000Z" };
const receipt = (id: string, amount: string): FifoPayment => ({ id, amount, paymentDate: "2026-11-28", createdAt: `2026-11-28T10:00:00.000Z` });

describe("Ancien impayé repris au démarrage", () => {
  it("affiche 200 DT de dette sans créer ni compter une séance", () => {
    expect(summarizeFinance([opening], [], [])).toMatchObject({ totalDue: "200.000", totalReceived: "0.000", remaining: "200.000", paidSessions: 0, partiallyPaidSessions: 0, unpaidSessions: 0 });
  });
  it("déduit 50 DT et conserve 150 DT à payer sans séance partielle artificielle", () => {
    const payments = [receipt("first", "50.000")];
    const plan = allocateFifo([opening], payments);
    expect(plan).toEqual([{ chargeId: "opening", paymentId: "first", amount: "50.000" }]);
    expect(summarizeFinance([opening], payments, plan)).toMatchObject({ remaining: "150.000", totalReceived: "50.000", unpaidSessions: 0, partiallyPaidSessions: 0 });
  });
  it("solde la reprise sans augmenter le compteur de séances réglées", () => {
    const payments = [receipt("first", "200.000")];
    expect(summarizeFinance([opening], payments, allocateFifo([opening], payments))).toMatchObject({ remaining: "0.000", paidSessions: 0 });
  });
  it("règle la reprise avant les séances et conserve leurs vrais compteurs", () => {
    const charges: FifoCharge[] = [{ id: "session", kind: "SESSION", amount: "20.000", startAt: "2026-11-20T08:00:00.000Z" }, opening];
    const payments = [receipt("first", "210.000")];
    const plan = allocateFifo(charges, payments);
    expect(plan).toEqual([{ chargeId: "opening", paymentId: "first", amount: "200.000" }, { chargeId: "session", paymentId: "first", amount: "10.000" }]);
    expect(summarizeFinance(charges, payments, plan)).toMatchObject({ totalDue: "220.000", remaining: "10.000", paidSessions: 0, partiallyPaidSessions: 1, unpaidSessions: 0 });
  });
  it("préserve les millimes de la reprise et des règlements", () => {
    const charges = [{ ...opening, amount: "200.001" }], payments = [receipt("first", "50.001")];
    expect(summarizeFinance(charges, payments, allocateFifo(charges, payments)).remaining).toBe("150.000");
  });
});
