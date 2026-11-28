import { describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { summarizeFinance } from "@/lib/finance";
import { atTunis } from "@/lib/scheduling";
import type { FinancialState } from "@/services/financial-state";

vi.mock("server-only", () => ({}));
vi.mock("@/server/db", () => ({ db: {} }));
import { financeArrays, previewFinancialChange } from "@/services/payments";

function fixture() {
  const charge = { id: "opening", kind: "OPENING_BALANCE", teacherId: "teacher", amount: new Prisma.Decimal("200.000"), session: null,
    openingDate: new Date("2026-01-10"), pricingSource: "HABITUEL", chargedAt: atTunis("2026-01-10", "00:00") };
  return { charges: [charge], receipts: [], chargeRows: [{ id: charge.id, kind: "OPENING_BALANCE", openingDate: "2026-01-10", amount: "200.000", paid: "0.000" }],
    allocationInputs: [], summary: () => summarizeFinance([{ id: "opening", amount: "200.000", kind: "OPENING_BALANCE" }], [], []) } as unknown as FinancialState;
}

describe("Aperçu d’un règlement de solde initial", () => {
  it("reprend la date réelle de dette sans exiger de séance et exclut le solde des compteurs de séances", () => {
    const state = fixture();
    const arrays = financeArrays(state);
    expect(arrays.charges[0]).toMatchObject({ id: "opening", kind: "OPENING_BALANCE", startAt: atTunis("2026-01-10", "00:00").toISOString() });
    const preview = previewFinancialChange(state, "teacher", "PAYMENT", {}, arrays.charges,
      [{ id: "receipt", amount: "80.000", paymentDate: "2026-01-10", createdAt: "2026-01-10T12:00:00Z" }], "receipt");
    expect(preview.after).toMatchObject({ totalDue: "200.000", totalReceived: "80.000", remaining: "120.000", paidSessions: 0, partiallyPaidSessions: 0, unpaidSessions: 0 });
    expect(preview.allocations[0]).toMatchObject({ kind: "OPENING_BALANCE", openingDate: "2026-01-10", sessionDate: "2026-01-10", allocated: "80.000", remaining: "120.000" });
    expect(preview.sessionsToSettle).toBe(0);
  });
  it("refuse un paiement ou une correction qui affecterait une somme avant la date de reprise", () => {
    const state = fixture();
    for (const operation of ["PAYMENT", "PRICE"]) expect(() => previewFinancialChange(state, "teacher", operation, {}, financeArrays(state).charges,
      [{ id: "receipt", amount: "80.000", paymentDate: "2026-01-09", createdAt: "2026-01-11T12:00:00Z" }], "receipt")).toThrow(/antérieure à la date du solde initial/);
  });
});
