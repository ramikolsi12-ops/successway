"use client";
import { useRef, useState } from "react";
import { Alert, App, Button, Checkbox, Descriptions, Drawer, Input, Modal, Space, Table, Tag } from "antd";
import { apiRequest } from "@/lib/api-client";
import { createIdempotencyKey } from "@/lib/idempotency-key";
import { formatMoney } from "@/lib/format";
import { tunisDate } from "@/lib/dates";
import { operationLabels, lossReasons, type OperationRow } from "@/types/buvette";
import { quantityLabel } from "./shared";
const dateTime = (date: string) => tunisDate(date).format("DD/MM/YYYY HH:mm");

export function HistoryTable({ history, onPage, onOpen }: { history: { items: OperationRow[]; total: number; page: number }; onPage: (page: number) => void; onOpen: (id: string) => void }) {
  return <Table<OperationRow> rowKey="id" dataSource={history.items} scroll={{ x: 1080 }} pagination={{ current: history.page, pageSize: 20, total: history.total, showSizeChanger: false, onChange: onPage }} columns={[
    { title: "Date · Tunis", dataIndex: "occurredAt", render: (value: string, row) => <Button type="link" onClick={() => onOpen(row.id)}>{dateTime(value)}</Button> },
    { title: "Opération", render: (_, row) => operationLabels[row.kind] },
    { title: "Produits / motif", render: (_, row) => row.lines.length ? row.lines.map(line => `${line.productName} × ${quantityLabel(line.quantity)}`).join(", ") : row.reason || "Reprise de caisse" },
    { title: "Montant", dataIndex: "amount", render: formatMoney }, { title: "Utilisateur", dataIndex: "recordedByName" },
    { title: "État", render: (_, row) => <Tag color={row.voidedAt ? "default" : "green"}>{row.voidedAt ? row.correction?.replacementId ? "Remplacée" : "Annulée" : "Validée"}</Tag> },
    { title: "", render: (_, row) => <Button onClick={() => onOpen(row.id)}>Détails</Button> },
  ]} />;
}

function CancelOperation({ row, onClose, onSaved }: { row: OperationRow; onClose: () => void; onSaved: () => Promise<void> }) {
  const [reason, setReason] = useState(""), [confirmed, setConfirmed] = useState(false), [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null);
  const busy = useRef(false), command = useRef<{ reason: string; key: string } | null>(null);
  const { message } = App.useApp();
  async function save() {
    if (busy.current || !confirmed || reason.trim().length < 3) return;
    busy.current = true; setSaving(true); setError(null);
    try {
      if (command.current?.reason !== reason.trim()) command.current = { reason: reason.trim(), key: createIdempotencyKey() };
      await apiRequest(`/api/buvette/operations/${row.id}`, { method: "PATCH", body: JSON.stringify({ reason: reason.trim(), confirmed: true, idempotencyKey: command.current.key }) });
      message.success("L’opération a été annulée et conservée dans l’historique."); onClose(); await onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "L’annulation n’a pas pu être enregistrée."); }
    finally { busy.current = false; setSaving(false); }
  }
  return <Modal open title={`Annuler · ${operationLabels[row.kind]}`} okText="Confirmer l’annulation" cancelText="Retour" onCancel={() => { if (!busy.current) onClose(); }} onOk={() => void save()} confirmLoading={saving} okButtonProps={{ danger: true, disabled: !confirmed || reason.trim().length < 3 }} mask={{ closable: !saving }} closable={!saving} keyboard={!saving}>
    <Alert title="L’historique sera conservé" description="Le stock, la caisse et les statistiques seront recalculés. Un achat dont l’annulation crée un stock négatif sera refusé." type="warning" showIcon className="form-alert" />
    {error && <Alert title={error} type="error" showIcon className="form-alert" />}
    <p>{dateTime(row.occurredAt)} · {formatMoney(row.amount)}</p><label>Motif obligatoire<Input.TextArea value={reason} rows={3} maxLength={2000} disabled={saving} onChange={event => { setReason(event.target.value); setConfirmed(false); }} /></label>
    <Checkbox className="buvette-line-actions" disabled={saving} checked={confirmed} onChange={event => setConfirmed(event.target.checked)}>Je confirme l’annulation de cette opération.</Checkbox>
  </Modal>;
}

export function OperationDetails({ row, onClose, onCorrect, onSaved, onOpen }: { row: OperationRow; onClose: () => void; onCorrect: (row: OperationRow) => void; onSaved: () => Promise<void>; onOpen: (id: string) => void }) {
  const [cancelling, setCancelling] = useState(false);
  return <Drawer open title={operationLabels[row.kind]} size={1000} onClose={onClose}>
    {row.voidedAt && <Alert type="warning" showIcon title={row.correction?.replacementId ? "Cette opération a été remplacée." : "Cette opération est annulée."} description={<>{row.voidReason}{row.correction && <> · {row.correction.adminName} · {dateTime(row.correction.createdAt)}</>}{row.correction?.replacementId && <Button type="link" onClick={() => onOpen(row.correction!.replacementId!)}>Voir l’opération de remplacement</Button>}</>} className="form-alert" />}
    <Descriptions bordered size="small" column={{ xs: 1, sm: 2 }} items={[
      { key: "date", label: "Date d’opération · Tunis", children: dateTime(row.occurredAt) }, { key: "recorded", label: "Enregistrée le", children: dateTime(row.createdAt) },
      { key: "user", label: "Utilisateur", children: row.recordedByName }, { key: "amount", label: "Montant", children: formatMoney(row.amount) },
      { key: "cash", label: "Mouvement de caisse", children: formatMoney(row.cashAmount) }, { key: "supplier", label: "Fournisseur", children: row.supplier || "—" },
      { key: "reason", label: "Motif", children: lossReasons[row.reason as keyof typeof lossReasons] ?? row.reason ?? "—" }, { key: "notes", label: "Commentaire", children: <span className="preserve-lines">{row.notes || "—"}</span> },
    ]} />
    <h3>Lignes de l’opération</h3><Table rowKey="id" dataSource={row.lines} pagination={false} scroll={{ x: 600 }} columns={[
      { title: "Produit / service", dataIndex: "productName" }, { title: "Quantité", dataIndex: "quantity", render: quantityLabel }, { title: "Prix / coût unitaire", dataIndex: "unitPrice", render: (value: string) => `${value.replace(".", ",")} DT` }, { title: "Montant", dataIndex: "amount", render: formatMoney },
    ]} />
    <h3>Valorisation FIFO courante</h3><Descriptions items={[
      { key: "cogs", label: "Coût des marchandises vendues", children: formatMoney(row.projection.cogs) }, { key: "loss", label: "Pertes de marchandises", children: formatMoney(row.projection.retailLoss) }, { key: "consumable", label: "Pertes de consommables", children: formatMoney(row.projection.consumableLoss) }, { key: "usage", label: "Valeur consommée", children: formatMoney(row.projection.consumptionCost) },
    ]} />
    <Table rowKey={(_, index) => String(index)} size="small" dataSource={row.projection.movements} pagination={false} scroll={{ x: 650 }} columns={[
      { title: "Lot d’origine", dataIndex: "lotId" }, { title: "Quantité entrée / sortie", dataIndex: "quantity", render: quantityLabel }, { title: "Valeur entrée / sortie", dataIndex: "cost", render: formatMoney },
    ]} />
    <h3>Historique des calculs FIFO</h3><p className="muted">Une saisie antérieure ou une correction peut produire une nouvelle valorisation. Chaque version précédente reste conservée.</p>
    <Table rowKey="version" size="small" pagination={false} dataSource={row.revisions} scroll={{ x: 850 }} columns={[{ title: "Version", dataIndex: "version" }, { title: "Calculée le", dataIndex: "createdAt", render: dateTime }, { title: "Utilisateur", render: (_, value) => value.payload.cause?.adminName ?? "—" }, { title: "Motif du calcul", render: (_, value) => value.payload.cause?.reason ?? "—" }, { title: "Coût vendu", render: (_, value) => formatMoney(value.payload.cogs) }, { title: "Perte marchandises", render: (_, value) => formatMoney(value.payload.retailLoss) }]} />
    {!row.voidedAt && <Space className="buvette-line-actions"><Button type="primary" onClick={() => onCorrect(row)}>Corriger l’opération</Button><Button danger onClick={() => setCancelling(true)}>Annuler l’opération</Button></Space>}
    {cancelling && <CancelOperation row={row} onClose={() => setCancelling(false)} onSaved={onSaved} />}
  </Drawer>;
}
