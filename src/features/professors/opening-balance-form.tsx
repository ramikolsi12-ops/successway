"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, App, Checkbox, DatePicker, Descriptions, Form, Input, Modal } from "antd";
import { apiRequest } from "@/lib/api-client";
import { createIdempotencyKey } from "@/lib/idempotency-key";
import { tunisDate } from "@/lib/dates";
import { formatMoney } from "@/lib/format";
import { normalizedAmount, sumMoney } from "@/features/payments/finance-ui";
import type { ProfessorRow } from "@/types/management";

export function OpeningBalanceForm({ professor, onClose, onSaved }: {
  professor: ProfessorRow; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const [fields, setFields] = useState({ amount: "", openingDate: tunisDate().format("YYYY-MM-DD"), reason: "", confirmed: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);
  const command = useRef<{ signature: string; id: string } | null>(null);
  const router = useRouter();
  const { message } = App.useApp();
  const amount = normalizedAmount(fields.amount);
  const reason = fields.reason.trim();
  const ready = Boolean(amount && fields.openingDate && fields.openingDate <= tunisDate().format("YYYY-MM-DD") && reason.length >= 3 && fields.confirmed);
  function change<K extends keyof typeof fields>(key: K, value: typeof fields[K]) {
    setFields(previous => ({ ...previous, [key]: value, ...(key !== "confirmed" ? { confirmed: false } : {}) }));
    setError(null);
  }
  async function save() {
    if (savingRef.current || !ready || !amount) return;
    savingRef.current = true; setSaving(true); setError(null);
    const input = { amount, openingDate: fields.openingDate, reason, confirmed: true };
    const signature = JSON.stringify(input);
    try {
      if (command.current?.signature !== signature) command.current = { signature, id: createIdempotencyKey() };
      await apiRequest(`/api/professors/${professor.id}/opening-balance`, { method: "POST", body: JSON.stringify({ ...input, idempotencyKey: command.current.id }) });
      message.success("L’ancien solde impayé a été enregistré.");
      router.refresh(); onClose();
      try { await onSaved(); } catch { message.warning("L’ancien solde est enregistré. Actualisez la fiche pour consulter les nouveaux montants."); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "L’ancien solde n’a pas pu être enregistré."); }
    finally { savingRef.current = false; setSaving(false); }
  }
  return <Modal open title="Saisir un ancien solde" width={680} onCancel={() => { if (!savingRef.current) onClose(); }} onOk={() => void save()}
    okText="Confirmer l’ancien solde" cancelText="Annuler" confirmLoading={saving} okButtonProps={{ disabled: !ready }}
    cancelButtonProps={{ disabled: saving }} closable={!saving} keyboard={!saving} mask={{ closable: !saving }}>
    <Alert type="warning" showIcon className="form-alert" title="Ajouter une dette ancienne encore impayée" description="Saisissez uniquement un montant que ce professeur doit encore au centre et qui n’est pas déjà comptabilisé dans les séances de l’application. Cette saisie est unique et doit précéder tout paiement enregistré." />
    {error && <Alert type="error" showIcon className="form-alert" title={error} />}
    <Descriptions size="small" column={1} items={[
      { key: "professor", label: "Professeur", children: professor.fullName },
      { key: "remaining", label: "Reste à encaisser actuel", children: formatMoney(professor.finance.remaining) },
      ...(amount ? [{ key: "after", label: "Reste à encaisser après saisie", children: formatMoney(sumMoney([professor.finance.remaining, amount])) }] : []),
    ]} />
    <Form layout="vertical" requiredMark disabled={saving}>
      <div className="form-columns">
        <Form.Item label="Ancien montant encore impayé (DT)" required validateStatus={fields.amount && !amount ? "error" : undefined} help={fields.amount && !amount ? "Saisissez un montant supérieur à zéro, avec trois décimales au maximum." : "Précision : 0,001 DT."}>
          <Input value={fields.amount} onChange={event => change("amount", event.target.value.replace(",", "."))} onBlur={() => { if (amount && amount !== fields.amount) change("amount", amount); }} inputMode="decimal" suffix="DT" maxLength={16} placeholder="200,000" />
        </Form.Item>
        <Form.Item label="Date de l’ancien solde" required><DatePicker allowClear={false} format="DD/MM/YYYY" value={fields.openingDate ? tunisDate(`${fields.openingDate}T12:00:00+01:00`) : null} disabledDate={date => date.format("YYYY-MM-DD") > tunisDate().format("YYYY-MM-DD")} onChange={date => change("openingDate", date?.format("YYYY-MM-DD") ?? "")} /></Form.Item>
      </div>
      <Form.Item label="Motif et origine de cette dette" required validateStatus={fields.reason && reason.length < 3 ? "error" : undefined} help={fields.reason && reason.length < 3 ? "Précisez le motif avec au moins trois caractères." : undefined}><Input.TextArea value={fields.reason} onChange={event => change("reason", event.target.value)} maxLength={2000} rows={3} /></Form.Item>
      <Form.Item required><Checkbox checked={fields.confirmed} onChange={event => change("confirmed", event.target.checked)}>Je confirme que ce montant correspond uniquement à une dette ancienne encore impayée, qui n’est pas déjà enregistrée dans les séances de l’application.</Checkbox></Form.Item>
    </Form>
    <p className="muted">Les paiements régleront cet ancien impayé en premier, puis les séances. Vérifiez le montant et la date : ils ne seront plus modifiables après confirmation.</p>
  </Modal>;
}
