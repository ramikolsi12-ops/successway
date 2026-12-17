"use client";
import { useRef, useState } from "react";
import { Alert, AutoComplete, Checkbox, Form, Input, Modal, Select } from "antd";
import { apiRequest } from "@/lib/api-client";
import { createIdempotencyKey } from "@/lib/idempotency-key";
import { formatMoney } from "@/lib/format";
import type { DebtParticipation, FinanceActivity, FinanceContributorRow, FinanceEntryKind, FinanceEntryRow, FinanceOverview } from "@/types/private-finance";

export type EntryDraft = { kind: FinanceEntryKind; activity?: FinanceActivity; original?: FinanceEntryRow; salaryMonth?: string; amount?: string };
export type SettingDraft = { mode: "contributor" | "salary-default" | "salary-override" | "debt-config"; contributor?: FinanceContributorRow; month?: string; debtAction?: "INITIALIZE" | "CORRECT" | "REDEFINE" };
const labels = { INCOME: "Enregistrer un revenu", EXPENSE: "Enregistrer une dépense", SALARY_PAYMENT: "Payer le salaire", CONTRIBUTION: "Enregistrer un apport personnel", DEBT: "Ajouter une nouvelle dette" };
const reasons = ["Électricité", "Eau", "Internet", "Maintenance", "Réparation", "Nettoyage", "Loyer", "Transport", "Semences", "Irrigation", "Main-d’œuvre", "Vente d’huile d’olive"];
const cleanAmount = (value: string) => value.trim().replace(",", ".");

function useSave(onClose: () => void, onSaved: () => Promise<void>) {
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null);
  const busy = useRef(false), previous = useRef<{ signature: string; key: string } | null>(null);
  async function save(path: string, method: string, data: Record<string, unknown>) {
    if (busy.current) return;
    busy.current = true; setSaving(true); setError(null);
    try {
      const signature = JSON.stringify({ path, method, data });
      if (previous.current?.signature !== signature) previous.current = { signature, key: createIdempotencyKey() };
      await apiRequest(`/api/gestion-financiere/${path}`, { method, body: JSON.stringify({ ...data, idempotencyKey: previous.current.key }) });
      onClose(); await onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "L’opération n’a pas pu être enregistrée."); }
    finally { busy.current = false; setSaving(false); }
  }
  return { save, saving, error };
}

export function FinanceEntryForm({ draft, data, onClose, onSaved }: { draft: EntryDraft; data: FinanceOverview; onClose: () => void; onSaved: () => Promise<void> }) {
  const original = draft.original;
  const [amount, setAmount] = useState(original?.amount ?? draft.amount ?? ""), [effectiveDate, setDate] = useState(original?.effectiveDate ?? data.today);
  const [reason, setReason] = useState(original?.reason ?? (draft.kind === "SALARY_PAYMENT" ? `Salaire ${draft.salaryMonth ?? data.today.slice(0, 7)}` : ""));
  const [notes, setNotes] = useState(original?.notes ?? ""), [personName, setPerson] = useState(original?.personName ?? ""), [concernedMonth, setConcernedMonth] = useState(original?.concernedMonth ?? "");
  const [salaryMonth, setSalaryMonth] = useState(original?.salaryMonth ?? draft.salaryMonth ?? data.today.slice(0, 7));
  const [contributorId, setContributor] = useState(original?.contributorId ?? ""), [activity, setActivity] = useState<FinanceActivity | null>(original?.activity ?? draft.activity ?? null);
  const [acknowledged, setAcknowledged] = useState(false), [changeReason, setChangeReason] = useState(""), [confirmed, setConfirmed] = useState(false);
  const command = useSave(onClose, onSaved);
  async function save() {
    await command.save(`ecritures${original ? `/${original.id}` : ""}`, original ? "PATCH" : "POST", {
      kind: draft.kind, activity, amount: cleanAmount(amount), effectiveDate, reason, notes: notes || null,
      personName: personName || null, concernedMonth: concernedMonth || null, salaryMonth: draft.kind === "SALARY_PAYMENT" ? salaryMonth : null,
      contributorId: draft.kind === "CONTRIBUTION" ? contributorId || null : null, acknowledged,
      ...(original ? { changeReason, confirmed } : {}),
    });
  }
  return <Modal open title={original ? "Corriger cette écriture" : labels[draft.kind]} onCancel={() => { if (!command.saving) onClose(); }} onOk={() => void save()} okText={original ? "Confirmer la correction" : "Enregistrer"} cancelText="Annuler" confirmLoading={command.saving} mask={{ closable: !command.saving }} closable={!command.saving} keyboard={!command.saving} width={640}>
    {command.error && <Alert showIcon type="error" title={command.error} />}
    <Form layout="vertical" disabled={command.saving} className="private-finance-form">
      <div className="finance-two"><Form.Item label="Montant (DT)" required><Input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0,000" maxLength={16} /></Form.Item><Form.Item label="Date effective" required><Input type="date" max={data.today} min="1900-01-01" value={effectiveDate} onChange={e => setDate(e.target.value)} /></Form.Item></div>
      {!original && data.debtConfiguration?.mode === "INSTANT" && effectiveDate < data.debtConfiguration.trackingStartDate && <Alert type="warning" showIcon title="Opération antidatée : conservée dans l’historique, exclue de la couverture par défaut." description="Si elle représente une nouvelle variation financière réelle, confirmez sa participation avec un motif dans Dette globale après l’enregistrement." />}
      {draft.kind === "DEBT" && <Form.Item label="Activité concernée (facultatif)"><Select allowClear value={activity ?? undefined} onChange={v => setActivity(v ?? null)} options={[{ value: "CENTRE", label: "Centre" }, { value: "HOUSING", label: "Logement" }, { value: "AGRICULTURE", label: "Agriculture" }]} /></Form.Item>}
      {draft.kind === "CONTRIBUTION" && <Form.Item label="Contributeur" required><Select value={contributorId || undefined} onChange={setContributor} options={data.contributors.filter(row => row.active || row.id === original?.contributorId).map(row => ({ value: row.id, label: `${row.name}${row.active ? "" : " (inactif)"}` }))} placeholder="Choisir une personne" /></Form.Item>}
      {draft.kind === "SALARY_PAYMENT" && <><Form.Item label="Mois du salaire" required><Input type="month" value={salaryMonth} onChange={e => setSalaryMonth(e.target.value)} /></Form.Item><Alert type="info" showIcon title="Seule la date effective du paiement détermine la dépense financière. Le montant restant dû sera contrôlé par le serveur." /></>}
      {(draft.kind === "INCOME" || draft.kind === "DEBT") && <Form.Item label={draft.kind === "DEBT" ? "Créancier (facultatif)" : activity === "HOUSING" ? "Personne logée" : "Acheteur (facultatif)"} required={activity === "HOUSING" && draft.kind === "INCOME"}><Input value={personName} onChange={e => setPerson(e.target.value)} maxLength={150} /></Form.Item>}
      {draft.kind === "INCOME" && activity === "HOUSING" && <Form.Item label="Mois concerné (facultatif)"><Input type="month" value={concernedMonth} onChange={e => setConcernedMonth(e.target.value)} /></Form.Item>}
      <Form.Item label="Motif / description" required><AutoComplete value={reason} onChange={setReason} options={reasons.map(value => ({ value }))} filterOption={(input, option) => String(option?.value).toLowerCase().includes(input.toLowerCase())} maxLength={300} placeholder="Saisissez un motif libre" /></Form.Item>
      <Form.Item label="Note (facultatif)"><Input.TextArea rows={3} maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} /></Form.Item>
      {draft.kind === "CONTRIBUTION" && <Form.Item><Checkbox checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)}>Je confirme qu’il s’agit de fonds personnels nouveaux, non remboursables, distincts d’un prêt et de bénéfices déjà comptabilisés. Cet apport ne crée aucun revenu d’activité ni mouvement de caisse buvette.</Checkbox></Form.Item>}
      {draft.kind === "DEBT" && <Form.Item><Checkbox checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)}>Je confirme qu’il s’agit d’une obligation supplémentaire, qui n’a pas déjà été déduite des bénéfices. Elle augmente la dette de référence et ne crée ni revenu ni dépense d’activité.</Checkbox></Form.Item>}
      {draft.kind === "EXPENSE" && activity === "CENTRE" && <Alert type="info" title="Enregistrez ici uniquement les charges générales du centre. Les dépenses de la buvette sont déjà intégrées à son bénéfice net." />}
      {original && <><Alert type="warning" showIcon title={`L’original de ${formatMoney(original.amount)} sera conservé et annulé, avec une écriture de remplacement.`} /><Form.Item label="Motif de correction" required><Input.TextArea value={changeReason} onChange={e => setChangeReason(e.target.value)} maxLength={1000} /></Form.Item><Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>Je confirme cette correction et le recalcul des périodes concernées.</Checkbox></>}
    </Form>
  </Modal>;
}

export function FinanceSettingForm({ draft, data, onClose, onSaved }: { draft: SettingDraft; data: FinanceOverview; onClose: () => void; onSaved: () => Promise<void> }) {
  const contributor = draft.contributor, config = data.debtConfiguration;
  const debtAction = draft.debtAction ?? (config ? "CORRECT" : "INITIALIZE");
  const [selectedMonth, setMonth] = useState(draft.month ?? data.today.slice(0, 7));
  const rule = data.salary.rules.find(row => row.effectiveMonth === selectedMonth), override = data.salary.overrides.find(row => row.month === selectedMonth);
  const initialAmount = draft.mode === "debt-config" ? debtAction === "CORRECT" ? config?.initialAmount ?? "" : "" : draft.mode === "salary-default" ? rule?.amount ?? "" : override?.amount ?? "";
  const [amount, setAmount] = useState(initialAmount);
  const initialNotes = draft.mode === "debt-config" ? config?.notes : draft.mode === "contributor" ? contributor?.notes : draft.mode === "salary-default" ? rule?.notes : override?.notes;
  const [name, setName] = useState(contributor?.name ?? ""), [active, setActive] = useState(contributor?.active ?? true), [notes, setNotes] = useState(initialNotes ?? "");
  const [restore, setRestore] = useState(false), [reason, setReason] = useState(""), [confirmed, setConfirmed] = useState(false);
  const command = useSave(onClose, onSaved);
  const titles = { contributor: contributor ? "Modifier le contributeur" : "Ajouter un contributeur", "salary-default": "Salaire mensuel par défaut", "salary-override": "Exception salariale pour un mois", "debt-config": debtAction === "REDEFINE" ? "Redéfinir la dette restante actuelle" : debtAction === "CORRECT" ? "Corriger le montant de référence" : "Initialiser la dette restante actuelle" };
  async function save() {
    if (draft.mode === "contributor") await command.save(`contributeurs${contributor ? `/${contributor.id}` : ""}`, contributor ? "PATCH" : "POST", { name, notes: notes || null, active, ...(contributor ? { expectedUpdatedAt: contributor.updatedAt, changeReason: reason, confirmed } : {}) });
    if (draft.mode === "salary-default") await command.save("salaire-defaut", "POST", { effectiveMonth: selectedMonth, amount: cleanAmount(amount), notes: notes || null, reason, confirmed, expectedUpdatedAt: rule?.updatedAt ?? null });
    if (draft.mode === "salary-override") await command.save("salaire-exception", "POST", { month: selectedMonth, amount: restore ? null : cleanAmount(amount), notes: notes || null, reason, confirmed, expectedUpdatedAt: override?.updatedAt ?? null });
    if (draft.mode === "debt-config") await command.save("configuration-dette", "POST", { action: debtAction, initialAmount: cleanAmount(amount), previousId: config?.versionId ?? null, reason, notes: notes || null, confirmed });
  }
  return <Modal open title={titles[draft.mode]} onCancel={() => { if (!command.saving) onClose(); }} onOk={() => void save()} okText="Enregistrer" cancelText="Annuler" confirmLoading={command.saving} mask={{ closable: !command.saving }} closable={!command.saving} keyboard={!command.saving} width={600}>
    {command.error && <Alert type="error" showIcon title={command.error} />}
    <Form layout="vertical" disabled={command.saving} className="private-finance-form">
      {draft.mode === "contributor" ? <><Form.Item label="Nom" required><Input value={name} onChange={e => setName(e.target.value)} maxLength={150} /></Form.Item><Form.Item><Checkbox checked={active} onChange={e => setActive(e.target.checked)}>Contributeur actif</Checkbox></Form.Item><Alert type="info" title="Cette personne n’a aucun compte de connexion. Une désactivation conserve tous ses apports." /></> : <>
        {(draft.mode === "salary-default" || draft.mode === "salary-override") && <Form.Item label={draft.mode === "salary-default" ? "À partir du mois" : "Mois concerné uniquement"} required><Input type="month" value={selectedMonth} onChange={e => { const next = e.target.value; setMonth(next); const record = draft.mode === "salary-default" ? data.salary.rules.find(row => row.effectiveMonth === next) : data.salary.overrides.find(row => row.month === next); setAmount(record?.amount ?? ""); setNotes(record?.notes ?? ""); }} /></Form.Item>}
        {draft.mode === "salary-override" && <Form.Item><Checkbox checked={restore} onChange={e => setRestore(e.target.checked)}>Revenir au salaire par défaut pour ce mois</Checkbox></Form.Item>}
        {!restore && <Form.Item label={draft.mode === "debt-config" ? debtAction === "CORRECT" ? "Montant de référence corrigé (DT, zéro autorisé)" : "Dette réelle restant à couvrir maintenant (DT, zéro autorisé)" : "Salaire prévu (DT, zéro autorisé)"} required><Input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} maxLength={16} /></Form.Item>}
        {draft.mode === "debt-config" && <Alert type="warning" showIcon title={debtAction === "CORRECT" ? "La date, l’heure et les opérations de la référence restent inchangées. Seul le montant de référence est corrigé." : "Vous êtes sur le point de définir une nouvelle dette restante de référence. Les opérations financières antérieures resteront disponibles dans les historiques, mais ne participeront plus à la couverture de cette nouvelle dette. Les prochaines opérations feront évoluer automatiquement le nouveau montant."} description={debtAction === "CORRECT" ? undefined : "La date et l’heure exactes seront enregistrées par le serveur. Le montant restant sera immédiatement égal au montant saisi."} />}
        {draft.mode === "salary-default" && <Alert type="info" title="Ce montant s’applique dès le mois choisi, jusqu’au prochain changement permanent. Les mois précédents et les exceptions déjà enregistrées sont conservés. Aucun paiement automatique n’est créé." />}
      </>}
      <Form.Item label="Note (facultatif)"><Input.TextArea rows={2} maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} /></Form.Item>
      {(draft.mode !== "contributor" || contributor) && <><Form.Item label="Motif" required><Input.TextArea rows={2} value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} /></Form.Item><Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>Je confirme ces valeurs et leur effet sur les calculs financiers. L’historique sera conservé.</Checkbox></>}
    </Form>
  </Modal>;
}

export function FinanceVoidForm({ entry, onClose, onSaved }: { entry: FinanceEntryRow; onClose: () => void; onSaved: () => Promise<void> }) {
  const [reason, setReason] = useState(""), [confirmed, setConfirmed] = useState(false);
  const command = useSave(onClose, onSaved);
  return <Modal open title="Annuler cette écriture" onCancel={() => { if (!command.saving) onClose(); }} onOk={() => void command.save(`ecritures/${entry.id}`, "DELETE", { reason, confirmed })} okText="Confirmer l’annulation" cancelText="Fermer" confirmLoading={command.saving} mask={{ closable: !command.saving }} closable={!command.saving} keyboard={!command.saving}>
    {command.error && <Alert type="error" title={command.error} showIcon />}<p>{entry.reason} · {formatMoney(entry.amount)} · {entry.effectiveDate}</p><Alert type="warning" showIcon title="L’écriture restera dans l’historique. Ses effets seront retirés des résultats et de toutes les situations de couverture ultérieures." /><Form layout="vertical"><Form.Item label="Motif d’annulation" required><Input.TextArea disabled={command.saving} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></Form.Item><Checkbox disabled={command.saving} checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>Je confirme cette annulation.</Checkbox></Form>
  </Modal>;
}

export function FinanceDebtDecisionForm({ candidate, data, onClose, onSaved }: { candidate: DebtParticipation; data: FinanceOverview; onClose: () => void; onSaved: () => Promise<void> }) {
  const [included, setIncluded] = useState<boolean | undefined>(), [reason, setReason] = useState(""), [confirmed, setConfirmed] = useState(false);
  const command = useSave(onClose, onSaved);
  return <Modal open title="Qualifier la participation de cette opération" onCancel={() => { if (!command.saving) onClose(); }} onOk={() => void command.save("decision-dette", "POST", { referenceId: data.debtConfiguration!.id, family: candidate.family, rootId: candidate.rootId, currentId: candidate.currentId, expectedAmount: candidate.amount, previousDecisionId: candidate.decisionId, included, reason, confirmed })} okText="Confirmer la décision" cancelText="Annuler" confirmLoading={command.saving} mask={{ closable: !command.saving }} closable={!command.saving} keyboard={!command.saving}>
    {command.error && <Alert type="error" title={command.error} showIcon />}
    <p>{candidate.label} · {candidate.date} · {formatMoney(candidate.amount)}</p>
    <Alert type="warning" showIcon title={candidate.status === "PENDING" ? "Opération antidatée : exclue de la couverture en attendant votre décision." : "La décision remplacera la qualification actuelle pour cette référence."} description="Une correction d’un ancien revenu ne constitue pas un nouveau remboursement. Enregistrez toute nouvelle sortie réelle comme une nouvelle dépense, avec sa date réelle." />
    <Form layout="vertical" disabled={command.saving} className="private-finance-form"><Form.Item label="Cette saisie représente" required><Select value={included === undefined ? undefined : included ? "new" : "historical"} onChange={value => setIncluded(value === "new")} options={[{ value: "historical", label: "Une opération historique déjà comprise dans la dette renseignée" }, { value: "new", label: "Une nouvelle variation financière réelle à prendre en compte" }]} /></Form.Item>
      {included && <Alert type="info" title="La variation sera rattachée à la référence actuelle à la date de cette confirmation, sans modifier les historiques du module source." />}
      <Form.Item label="Justification" required><Input.TextArea maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></Form.Item><Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)}>Je confirme cette qualification et l’absence de double comptabilisation.</Checkbox>
    </Form>
  </Modal>;
}
