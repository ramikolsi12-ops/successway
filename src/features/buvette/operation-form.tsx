"use client";
import { useRef, useState } from "react";
import { Alert, App, Button, Checkbox, DatePicker, Form, Input, Modal, Select, Space, Table } from "antd";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { apiRequest } from "@/lib/api-client";
import { createIdempotencyKey } from "@/lib/idempotency-key";
import { tunisDate, tunisInputISO } from "@/lib/dates";
import { formatMoney } from "@/lib/format";
import { operationLabels, lossReasons, type BuvetteOverview, type OperationKind, type OperationRow } from "@/types/buvette";
import { lineTotal, milli, fromMilli, quantityLabel } from "./shared";
import { ProductForm } from "./product-form";

interface DraftLine { key: string; productId: string; quantity: string; totalCost: string; costMode: string; unitPrice: string; newSalePrice: string }
const newLine = (productId = "", price = "") => ({ key: createIdempotencyKey(), productId, quantity: "1", totalCost: "", costMode: "total", unitPrice: price, newSalePrice: "" });
const purchaseCost = (line: DraftLine) => line.costMode === "unit" ? lineTotal(line.quantity, line.totalCost) : milli(line.totalCost) === null ? null : fromMilli(milli(line.totalCost)!);
export function OperationForm({ data, kind, productId, original, onClose, onSaved }: { data: BuvetteOverview; kind: OperationKind; productId?: string; original?: OperationRow; onClose: () => void; onSaved: () => Promise<void> }) {
  const [localData, setLocalData] = useState(data);
  const [date, setDate] = useState(original ? tunisDate(original.occurredAt) : tunisDate());
  const [lines, setLines] = useState<DraftLine[]>(() => original ? original.lines.map(line => ({ key: line.id, productId: line.productId ?? line.copyKind!, quantity: line.quantity, totalCost: line.amount, costMode: "total", unitPrice: line.unitPrice.replace(/(\.\d{3})\d*$/, "$1"), newSalePrice: line.newSalePrice ?? "" })) : kind === "COPY" ? [newLine("BLACK_WHITE", data.rates.find(row => row.kind === "BLACK_WHITE")?.price ?? ""), newLine("COLOR", data.rates.find(row => row.kind === "COLOR")?.price ?? "")].map(line => ({ ...line, quantity: "0" })) : [newLine(productId, data.products.find(row => row.id === productId)?.salePrice ?? "")] );
  const [supplier, setSupplier] = useState(original?.supplier ?? ""), [notes, setNotes] = useState(original?.notes ?? ""), [reason, setReason] = useState(original?.reason ?? ""), [correctionReason, setCorrectionReason] = useState("");
  const [amount, setAmount] = useState(original?.amount ?? ""), [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null), [newProduct, setNewProduct] = useState(false);
  const busy = useRef(false), command = useRef<{ signature: string; key: string } | null>(null);
  const { message } = App.useApp();
  const inbound = kind === "PURCHASE" || kind === "INITIAL_STOCK", cash = ["OPENING_CASH", "CASH_IN", "CASH_OUT", "EXPENSE"].includes(kind), priced = kind === "SALE" || kind === "COPY";
  const eligible = localData.products.filter(product => (product.active || Boolean(original) || ["LOSS", "CONSUMPTION"].includes(kind)) && (kind !== "SALE" || product.kind === "RETAIL") && (kind !== "CONSUMPTION" || product.kind === "CONSUMABLE"));
  const values = lines.filter(line => kind !== "COPY" || milli(line.quantity) !== 0n);
  const total = cash ? (milli(amount) === null ? null : fromMilli(milli(amount)!)) : priced || inbound ? values.reduce<string | null>((sum, line) => {
    const value = inbound ? purchaseCost(line) : lineTotal(line.quantity, line.unitPrice);
    return sum === null || value === null ? null : fromMilli(milli(sum)! + milli(value)!);
  }, "0.000") : "0.000";
  function update(key: string, field: keyof DraftLine, value: string) { setLines(previous => previous.map(line => line.key === key ? { ...line, [field]: value, ...(field === "productId" ? { unitPrice: eligible.find(product => product.id === value)?.salePrice ?? "", newSalePrice: "", totalCost: "" } : {}) } : line)); setConfirmed(false); setError(null); }
  async function save() {
    if (busy.current || !confirmed || total === null) return;
    busy.current = true; setSaving(true); setError(null);
    try {
      const operation = { kind, occurredAt: tunisInputISO(date), supplier: supplier || null, notes: notes || null, reason: reason || null, ...(cash ? { amount: amount.replace(",", ".") } : {}),
        lines: cash ? [] : values.map(line => ({ ...(kind === "COPY" ? { copyKind: line.productId } : { productId: line.productId }), quantity: line.quantity.replace(",", "."), ...(inbound ? { totalCost: purchaseCost(line)!, ...(line.newSalePrice ? { newSalePrice: line.newSalePrice.replace(",", ".") } : {}) } : priced ? { unitPrice: line.unitPrice.replace(",", ".") } : {}) })) };
      const input = original ? { reason: correctionReason, replacement: operation, confirmed: true } : { ...operation, confirmed: true };
      const signature = JSON.stringify(input);
      if (command.current?.signature !== signature) command.current = { signature, key: createIdempotencyKey() };
      await apiRequest(`/api/buvette/operations${original ? `/${original.id}` : ""}`, { method: original ? "PATCH" : "POST", body: JSON.stringify({ ...input, idempotencyKey: command.current.key }) });
      message.success(original ? "L’opération a été corrigée ; son original est conservé." : "L’opération a été enregistrée."); onClose(); await onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "L’opération n’a pas pu être enregistrée."); }
    finally { busy.current = false; setSaving(false); }
  }
  return <Modal open title={`${original ? "Corriger · " : ""}${operationLabels[kind]}`} width={inbound ? 1080 : 900} onCancel={() => { if (!busy.current) onClose(); }} onOk={() => void save()} okText={original ? "Confirmer la correction" : priced ? `Encaisser ${total ? formatMoney(total) : ""}` : "Confirmer l’opération"} cancelText="Annuler" confirmLoading={saving} okButtonProps={{ disabled: !confirmed || total === null }} closable={!saving} keyboard={!saving} mask={{ closable: !saving }}>
    {error && <Alert className="form-alert" title={error} type="error" showIcon />}
    {original && <Alert className="form-alert" title="L’original et ses anciens calculs restent dans l’historique." description="La correction recalculera les lots FIFO et ajoutera les écritures de caisse nécessaires. Elle sera refusée si un stock devient incohérent." type="warning" showIcon />}
    {kind === "INITIAL_STOCK" && <Alert className="form-alert" title="Marchandises déjà présentes à la mise en service" description="Cette reprise valorise le stock sans créer de dépense ni de sortie de caisse. Renseignez le coût total, ou quantité × coût unitaire." type="info" showIcon />}
    {kind === "OPENING_CASH" && <Alert className="form-alert" title="Montant physique de départ · ce n’est ni une vente ni un bénéfice" description="Une seule reprise de caisse active est autorisée." type="info" showIcon />}
    {(kind === "LOSS" || kind === "CONSUMPTION") && <Alert className="form-alert" title={kind === "LOSS" ? "La perte diminue le stock sans nouvelle sortie de caisse." : "La consommation diminue le stock sans compter une seconde dépense."} type="info" showIcon />}
    <Form layout="vertical" disabled={saving}>
      <div className="buvette-form-grid"><Form.Item label="Date et heure · Tunis" required><DatePicker showTime allowClear={false} format="DD/MM/YYYY HH:mm" value={date} disabledDate={value => value.format("YYYY-MM-DD") > tunisDate().format("YYYY-MM-DD")} onChange={value => { if (value) { setDate(value); setConfirmed(false); } }} /></Form.Item>{kind === "PURCHASE" && <Form.Item label="Fournisseur"><Input value={supplier} maxLength={200} onChange={event => setSupplier(event.target.value)} /></Form.Item>}</div>
      {!cash && <><Table<DraftLine> size="small" rowKey="key" dataSource={lines} pagination={false} scroll={{ x: inbound ? 880 : 640 }} columns={[
        { title: kind === "COPY" ? "Photocopie" : "Produit", width: 245, render: (_, line) => kind === "COPY" ? (line.productId === "COLOR" ? "Couleur" : "Noir et blanc") : <Select aria-label="Produit" showSearch optionFilterProp="label" value={line.productId || undefined} style={{ width: "100%" }} placeholder="Choisir le produit" onChange={value => update(line.key, "productId", value)} options={eligible.map(product => ({ value: product.id, label: `${product.name} · ${quantityLabel(product.quantity)} ${product.unit}` }))} /> },
        { title: kind === "COPY" ? "Pages facturées" : "Quantité", width: 110, render: (_, line) => <Input aria-label="Quantité" inputMode="decimal" value={line.quantity} onChange={event => update(line.key, "quantity", event.target.value)} /> },
        ...(inbound ? [{ title: "Coût d’achat (DT)", width: 210, render: (_: unknown, line: DraftLine) => <Space orientation="vertical" size={4}><Select aria-label="Mode du coût d’achat" value={line.costMode} onChange={value => update(line.key, "costMode", value)} options={[{ value: "total", label: "Coût total de la ligne" }, { value: "unit", label: "Coût unitaire" }]} /><Input aria-label="Coût d’achat" inputMode="decimal" value={line.totalCost} onChange={event => update(line.key, "totalCost", event.target.value)} /><small>{purchaseCost(line) ? `Total : ${formatMoney(purchaseCost(line)!)}` : "—"}</small></Space> },
          { title: "Prix de vente (facultatif)", width: 160, render: (_: unknown, line: DraftLine) => <Input aria-label="Nouveau prix de vente" disabled={saving || localData.products.find(product => product.id === line.productId)?.kind !== "RETAIL"} inputMode="decimal" placeholder="Conserver" value={line.newSalePrice} onChange={event => update(line.key, "newSalePrice", event.target.value)} /> }] : priced ? [{ title: "Prix unitaire (DT)", width: 140, render: (_: unknown, line: DraftLine) => <Input aria-label="Prix unitaire" inputMode="decimal" value={line.unitPrice} onChange={event => update(line.key, "unitPrice", event.target.value)} /> }] : []),
        ...(priced ? [{ title: "Total", width: 130, render: (_: unknown, line: DraftLine) => { const value = lineTotal(line.quantity, line.unitPrice); return value ? formatMoney(value) : "—"; } }] : []),
        ...(kind !== "COPY" ? [{ title: "", width: 48, render: (_: unknown, line: DraftLine) => <Button type="text" danger aria-label="Retirer la ligne" icon={<DeleteOutlined />} disabled={saving} onClick={() => { setLines(previous => previous.filter(item => item.key !== line.key)); setConfirmed(false); }} /> }] : []),
      ]} />
      {kind !== "COPY" && <Space wrap className="buvette-line-actions"><Button icon={<PlusOutlined />} disabled={saving || lines.length >= 100} onClick={() => { setLines(previous => [...previous, newLine()]); setConfirmed(false); }}>Ajouter une ligne</Button>{inbound && <Button disabled={saving} onClick={() => setNewProduct(true)}>Créer un nouveau produit</Button>}</Space>}</>}
      {cash && <Form.Item label="Montant (DT)" required><Input inputMode="decimal" value={amount} suffix="DT" onChange={event => { setAmount(event.target.value); setConfirmed(false); }} /></Form.Item>}
      {["LOSS", "CASH_IN", "CASH_OUT", "EXPENSE"].includes(kind) && <Form.Item label="Motif" required>{kind === "LOSS" ? <Select value={reason || undefined} onChange={value => { setReason(value); setConfirmed(false); }} options={Object.entries(lossReasons).map(([value, label]) => ({ value, label }))} /> : <Input value={reason} maxLength={2000} onChange={event => { setReason(event.target.value); setConfirmed(false); }} />}</Form.Item>}
      <Form.Item label="Commentaire"><Input.TextArea value={notes} rows={2} maxLength={2000} onChange={event => setNotes(event.target.value)} /></Form.Item>
      {original && <Form.Item label="Motif de la correction" required><Input.TextArea value={correctionReason} rows={2} maxLength={2000} onChange={event => { setCorrectionReason(event.target.value); setConfirmed(false); }} /></Form.Item>}
      {(priced || inbound || cash) && <div className="buvette-form-total"><span>{inbound ? "Valeur totale" : cash ? "Montant du mouvement" : "Total à encaisser · Espèces"}</span><strong>{total ? formatMoney(total) : "—"}</strong></div>}
      <Checkbox checked={confirmed} disabled={saving} onChange={event => setConfirmed(event.target.checked)}>Je confirme les quantités, les montants et la date de cette opération.</Checkbox>
    </Form>
    {newProduct && <ProductForm data={localData} onClose={() => setNewProduct(false)} onSaved={async id => { const next = await apiRequest<BuvetteOverview>(`/api/buvette?from=${data.from}&to=${data.to}`); setLocalData(next); if (id) setLines(previous => [...previous.filter(line => line.productId), newLine(id, next.products.find(product => product.id === id)?.salePrice ?? "")]); }} />}
  </Modal>;
}
