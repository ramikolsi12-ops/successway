import "server-only";
import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { assertPrivateFinanceAccess } from "@/server/private-finance-access";
import { BusinessError } from "@/lib/business-error";
import { money } from "@/lib/money";
import { salaryForMonth } from "@/lib/private-finance";
import { uuidSchema } from "@/validations/management";
import { financeContributorSchema, financeDebtConfigSchema, financeDebtDecisionSchema, financeEntrySchema, financeSalaryOverrideSchema, financeSalaryRuleSchema, financeVoidSchema } from "@/validations/private-finance";
import { missingRecord, type Actor, type Transaction } from "@/services/management-shared";
import { readPrivateFinanceSources } from "@/services/private-finance-sources";
import { createDebtSnapshot, financeReferenceInstant, readFinanceDebtState } from "@/services/private-finance-debt";
import { FinanceTimeline } from "@/lib/private-finance";
import { tunisDate } from "@/lib/dates";

const date = (value: string) => new Date(`${value}T00:00:00Z`);
const month = (value: string) => date(`${value}-01`);
const monthKey = (value: Date) => value.toISOString().slice(0, 7);
const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value));

/** A separate lock and journal; never touches the centre/buvette write paths. */
async function command(key: string, action: string, input: unknown, actor: Actor, work: (tx: Transaction) => Promise<{ id: string }>, freezeSources = false) {
  const requestHash = createHash("sha256").update(JSON.stringify({ action, input, actor: actor.id })).digest("hex");
  return db.$transaction(async tx => {
    // One consistent order; legacy writers already use these source-specific locks.
    // At READ COMMITTED, the source snapshot is taken after any waiting writer commits.
    if (freezeSources) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(736204)::text`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(736205)::text`;
    }
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(736206)::text`;
    await assertPrivateFinanceAccess(tx, actor);
    const previous = await tx.financeCommand.findUnique({ where: { id: key } });
    if (previous) {
      if (previous.requestHash !== requestHash) throw new BusinessError("Cette clé a déjà servi à une autre opération. Actualisez le formulaire.", 409);
      return previous.result as { id: string };
    }
    await tx.$queryRaw`SELECT set_config('successway.private_command', ${key}, true)`;
    const result = await work(tx);
    await tx.financeCommand.create({ data: { id: key, action, requestHash, adminId: actor.id, result } });
    return result;
  }, { timeout: 30000, maxWait: 20000 });
}

async function audit(tx: Transaction, actor: Actor, commandId: string, action: string, entityType: string, entityId: string, reason: string, before: unknown, after: unknown) {
  await tx.financeAudit.create({ data: { adminId: actor.id, commandId, action, entityType, entityId, reason, before: json(before), after: json(after) } });
}
function confirmChange(confirmed: boolean, reason?: string) {
  if (!confirmed || !reason?.trim()) throw new BusinessError("Confirmez la correction et renseignez son motif.");
}
function checkVersion(before: { updatedAt: Date } | null, expected?: string | null) {
  if ((before?.updatedAt.toISOString() ?? null) !== (expected ?? null)) throw new BusinessError("Cette fiche a changé. Actualisez les données avant de continuer.", 409);
}

export async function salarySource(tx: Transaction) {
  const [rules, overrides, payments] = await Promise.all([
    tx.financeSalaryRule.findMany({ orderBy: { effectiveMonth: "asc" } }), tx.financeSalaryOverride.findMany({ orderBy: { month: "asc" } }),
    tx.financeEntry.findMany({ where: { kind: "SALARY_PAYMENT", voidedAt: null }, select: { salaryMonth: true, amount: true } }),
  ]);
  return { rules: rules.map(row => ({ ...row, amount: row.amount.toFixed(3), effectiveMonth: monthKey(row.effectiveMonth), updatedAt: row.updatedAt.toISOString(), createdAt: row.createdAt.toISOString() })),
    overrides: overrides.map(row => ({ ...row, amount: row.amount?.toFixed(3) ?? null, month: monthKey(row.month), updatedAt: row.updatedAt.toISOString(), createdAt: row.createdAt.toISOString() })),
    payments: payments.map(row => ({ salaryMonth: monthKey(row.salaryMonth!), amount: row.amount.toFixed(3) })) };
}
async function assertSalaryIntegrity(tx: Transaction) {
  const source = await salarySource(tx);
  const months = new Set([...source.payments.map(row => row.salaryMonth), ...source.overrides.filter(row => row.amount !== null).map(row => row.month)]);
  for (const key of months) {
    const row = salaryForMonth(key, source.rules, source.overrides, source.payments);
    if (row.expected === null) throw new BusinessError(`Configurez le salaire par défaut applicable à ${key} avant cette opération.`, 409);
    if (money(row.paid).gt(row.expected)) throw new BusinessError(`Le salaire de ${key} a déjà reçu ${row.paid} DT. Corrigez d’abord les paiements : le montant prévu ne peut pas être inférieur au montant payé.`, 409);
  }
}

export async function saveFinanceEntry(input: unknown, actor: Actor, originalId?: string) {
  const data = financeEntrySchema.parse(input);
  if (originalId) { uuidSchema.parse(originalId); confirmChange(data.confirmed, data.changeReason); }
  return command(data.idempotencyKey, originalId ? "CORRECTION_ECRITURE" : "AJOUT_ECRITURE", { ...data, originalId }, actor, async tx => {
    const before = originalId ? await tx.financeEntry.findUnique({ where: { id: originalId } }) : null;
    if (originalId && !before) missingRecord("Écriture");
    if (before?.voidedAt) throw new BusinessError("Cette écriture est déjà annulée ou corrigée. Actualisez l’historique.", 409);
    if (before && before.kind !== data.kind) throw new BusinessError("La nature d’une écriture ne peut pas changer. Annulez-la puis créez une autre écriture.", 409);
    if (data.contributorId) {
      const contributor = await tx.financeContributor.findUnique({ where: { id: data.contributorId } });
      if (!contributor) missingRecord("Contributeur");
      if (!contributor.active && before?.contributorId !== contributor.id) throw new BusinessError("Ce contributeur est inactif. Réactivez-le avant un nouvel apport.", 409);
    }
    if (before) {
      await audit(tx, actor, data.idempotencyKey, "CORRECTION_ORIGINAL", "FinanceEntry", before.id, data.changeReason!, before, { voided: true });
      await tx.financeEntry.update({ where: { id: before.id }, data: { voidedAt: new Date(), voidReason: data.changeReason } });
    }
    const entry = await tx.financeEntry.create({ data: { kind: data.kind, activity: data.activity, amount: money(data.amount), effectiveDate: date(data.effectiveDate), reason: data.reason, notes: data.notes,
      personName: data.personName, concernedMonth: data.concernedMonth ? month(data.concernedMonth) : null, salaryMonth: data.salaryMonth ? month(data.salaryMonth) : null,
      contributorId: data.contributorId, acknowledged: data.acknowledged, recordedById: actor.id, replacesId: originalId } });
    if (data.kind === "SALARY_PAYMENT") await assertSalaryIntegrity(tx);
    await audit(tx, actor, data.idempotencyKey, before ? "REMPLACEMENT_ECRITURE" : "AJOUT_ECRITURE", "FinanceEntry", entry.id, data.changeReason ?? data.reason, before, entry);
    return { id: entry.id };
  });
}

export async function voidFinanceEntry(id: string, input: unknown, actor: Actor) {
  uuidSchema.parse(id); const data = financeVoidSchema.parse(input);
  return command(data.idempotencyKey, "ANNULATION_ECRITURE", { ...data, id }, actor, async tx => {
    const before = await tx.financeEntry.findUnique({ where: { id } });
    if (!before) missingRecord("Écriture");
    if (before.voidedAt) throw new BusinessError("Cette écriture est déjà annulée ou corrigée.", 409);
    await audit(tx, actor, data.idempotencyKey, "ANNULATION_ECRITURE", "FinanceEntry", id, data.reason, before, { voided: true });
    await tx.financeEntry.update({ where: { id }, data: { voidedAt: new Date(), voidReason: data.reason } });
    return { id };
  });
}

export async function saveFinanceContributor(input: unknown, actor: Actor, id?: string) {
  const data = financeContributorSchema.parse(input);
  if (id) { uuidSchema.parse(id); confirmChange(data.confirmed, data.changeReason); }
  return command(data.idempotencyKey, "CONTRIBUTEUR", { ...data, id }, actor, async tx => {
    const before = id ? await tx.financeContributor.findUnique({ where: { id } }) : null;
    if (id && !before) missingRecord("Contributeur");
    checkVersion(before, data.expectedUpdatedAt);
    const values = { name: data.name, active: data.active, notes: data.notes };
    if (before) await audit(tx, actor, data.idempotencyKey, "MODIFICATION_CONTRIBUTEUR", "FinanceContributor", id!, data.changeReason!, before, values);
    const row = id ? await tx.financeContributor.update({ where: { id }, data: values }) : await tx.financeContributor.create({ data: values });
    if (!before) await audit(tx, actor, data.idempotencyKey, "AJOUT_CONTRIBUTEUR", "FinanceContributor", row.id, "Création d’un contributeur sans compte de connexion.", null, row);
    return { id: row.id };
  });
}

export async function saveFinanceSalaryRule(input: unknown, actor: Actor) {
  const data = financeSalaryRuleSchema.parse(input);
  return command(data.idempotencyKey, "SALAIRE_DEFAUT", data, actor, async tx => {
    const effectiveMonth = month(data.effectiveMonth);
    const before = await tx.financeSalaryRule.findUnique({ where: { effectiveMonth } });
    checkVersion(before, data.expectedUpdatedAt);
    const values = { amount: money(data.amount), notes: data.notes };
    if (before) await audit(tx, actor, data.idempotencyKey, "MODIFICATION_SALAIRE_DEFAUT", "FinanceSalaryRule", before.id, data.reason, before, values);
    const row = await tx.financeSalaryRule.upsert({ where: { effectiveMonth }, create: { effectiveMonth, ...values }, update: values });
    await assertSalaryIntegrity(tx);
    if (!before) await audit(tx, actor, data.idempotencyKey, "AJOUT_SALAIRE_DEFAUT", "FinanceSalaryRule", row.id, data.reason, null, row);
    return { id: row.id };
  });
}

export async function saveFinanceSalaryOverride(input: unknown, actor: Actor) {
  const data = financeSalaryOverrideSchema.parse(input);
  return command(data.idempotencyKey, "EXCEPTION_SALAIRE", data, actor, async tx => {
    const effectiveMonth = month(data.month);
    const before = await tx.financeSalaryOverride.findUnique({ where: { month: effectiveMonth } });
    checkVersion(before, data.expectedUpdatedAt);
    const values = { amount: data.amount === null ? null : money(data.amount), notes: data.notes };
    if (before) await audit(tx, actor, data.idempotencyKey, "MODIFICATION_EXCEPTION", "FinanceSalaryOverride", before.id, data.reason, before, values);
    const row = await tx.financeSalaryOverride.upsert({ where: { month: effectiveMonth }, create: { month: effectiveMonth, ...values }, update: values });
    await assertSalaryIntegrity(tx);
    if (!before) await audit(tx, actor, data.idempotencyKey, "AJOUT_EXCEPTION", "FinanceSalaryOverride", row.id, data.reason, null, row);
    return { id: row.id };
  });
}

export async function saveFinanceDebtConfiguration(input: unknown, actor: Actor) {
  const data = financeDebtConfigSchema.parse(input);
  return command(data.idempotencyKey, `REFERENCE_DETTE_${data.action}`, data, actor, async tx => {
    const now = await financeReferenceInstant(tx), sources = await readPrivateFinanceSources(tx, now);
    const state = await readFinanceDebtState(tx, sources.sources, new FinanceTimeline(sources.flows), tunisDate(now).format("YYYY-MM-DD"));
    if ((state.config?.versionId ?? null) !== data.previousId) throw new BusinessError("La configuration a changé. Actualisez avant de confirmer.", 409);
    if (data.action === "INITIALIZE" && state.config) throw new BusinessError("Une dette existe déjà. Utilisez la redéfinition explicite.", 409);
    if (data.action !== "INITIALIZE" && !state.config) throw new BusinessError("Initialisez d’abord la dette restante.", 409);
    if (data.action === "CORRECT") {
      const row = await tx.financeDebtCorrection.create({ data: { referenceId: state.latest?.id, legacyConfigurationId: state.latest ? null : state.old!.id,
        initialAmount: money(data.initialAmount), reason: data.reason, notes: data.notes, adminId: actor.id, createdAt: now } });
      await audit(tx, actor, data.idempotencyKey, "CORRECTION_MONTANT_REFERENCE", "FinanceDebtCorrection", row.id, data.reason, state.config, row);
      return { id: row.id };
    }
    const snapshot = createDebtSnapshot(sources.sources, now);
    const row = await tx.financeDebtReference.create({ data: { initialAmount: money(data.initialAmount), referenceAt: now, snapshot: json(snapshot), reason: data.reason, notes: data.notes, adminId: actor.id, createdAt: now } });
    await audit(tx, actor, data.idempotencyKey, data.action === "INITIALIZE" ? "INITIALISATION_DETTE_RESTANTE" : "REDEFINITION_DETTE_RESTANTE", "FinanceDebtReference", row.id, data.reason, state.config, row);
    return { id: row.id };
  }, true);
}

export async function saveFinanceDebtDecision(input: unknown, actor: Actor) {
  const data = financeDebtDecisionSchema.parse(input);
  return command(data.idempotencyKey, "DECISION_PARTICIPATION", data, actor, async tx => {
    const now = await financeReferenceInstant(tx), sources = await readPrivateFinanceSources(tx, now);
    const state = await readFinanceDebtState(tx, sources.sources, new FinanceTimeline(sources.flows), tunisDate(now).format("YYYY-MM-DD"));
    if (state.latest?.id !== data.referenceId) throw new BusinessError("La référence a changé. Actualisez avant de décider.", 409);
    const candidate = state.participation.find(row => row.family === data.family && row.rootId === data.rootId);
    if (!candidate || candidate.currentId !== data.currentId || candidate.amount !== data.expectedAmount || candidate.decisionId !== data.previousDecisionId) throw new BusinessError("Cette opération a changé ou appartient déjà à la référence. Actualisez avant de décider.", 409);
    const row = await tx.financeDebtDecision.create({ data: { referenceId: data.referenceId, family: data.family, rootId: data.rootId, included: data.included, reason: data.reason, adminId: actor.id, decidedAt: now } });
    await audit(tx, actor, data.idempotencyKey, "DECISION_PARTICIPATION", "FinanceDebtDecision", row.id, data.reason, candidate, row);
    return { id: row.id };
  }, true);
}
