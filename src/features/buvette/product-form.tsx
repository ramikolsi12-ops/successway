"use client";
import { useRef, useState } from "react";
import { Alert, App, Button, Form, Input, Modal, Select, Switch } from "antd";
import { apiRequest } from "@/lib/api-client";
import { createIdempotencyKey } from "@/lib/idempotency-key";
import type { BuvetteOverview, BuvetteProductRow } from "@/types/buvette";

export function ProductForm({ data, product, onClose, onSaved }: { data: BuvetteOverview; product?: BuvetteProductRow; onClose: () => void; onSaved: (id?: string) => Promise<void> }) {
  const [form] = Form.useForm();
  const [categories, setCategories] = useState(data.categories);
  const [category, setCategory] = useState("");
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null);
  const busy = useRef(false), command = useRef<{ signature: string; key: string } | null>(null);
  const categoryCommand = useRef<{ name: string; key: string } | null>(null);
  const kind = Form.useWatch("kind", form) ?? product?.kind ?? "RETAIL";
  const { message } = App.useApp();
  async function createCategory() {
    if (busy.current || !category.trim()) return;
    busy.current = true; setSaving(true); setError(null);
    try {
      const name = category.trim();
      if (categoryCommand.current?.name !== name) categoryCommand.current = { name, key: createIdempotencyKey() };
      const result = await apiRequest<{ id: string }>("/api/buvette/categories", { method: "POST", body: JSON.stringify({ name, idempotencyKey: categoryCommand.current.key }) });
      setCategories(previous => previous.some(row => row.id === result.id) ? previous : [...previous, { id: result.id, name }]);
      form.setFieldValue("categoryId", result.id); setCategory("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "La catégorie n’a pas pu être créée."); }
    finally { busy.current = false; setSaving(false); }
  }
  async function save() {
    if (busy.current) return;
    const fields = await form.validateFields().catch(() => null);
    if (!fields || busy.current) return;
    busy.current = true; setSaving(true); setError(null);
    try {
      const values = { ...fields, salePrice: fields.kind === "RETAIL" ? String(fields.salePrice ?? "").replace(",", ".") : null, lowStockThreshold: String(fields.lowStockThreshold ?? "0").replace(",", ".") };
      const signature = JSON.stringify(values);
      if (command.current?.signature !== signature) command.current = { signature, key: createIdempotencyKey() };
      const result = await apiRequest<{ id: string }>(`/api/buvette/products${product ? `/${product.id}` : ""}`, { method: product ? "PATCH" : "POST", body: JSON.stringify({ ...values, idempotencyKey: command.current.key }) });
      message.success(product ? "Le produit a été modifié." : "Le produit a été créé. Ajoutez son stock initial ou un achat.");
      onClose(); await onSaved(result.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Le produit n’a pas pu être enregistré."); }
    finally { busy.current = false; setSaving(false); }
  }
  return <Modal open title={product ? "Modifier le produit" : "Nouveau produit"} onCancel={() => { if (!busy.current) onClose(); }} onOk={() => void save()} confirmLoading={saving} okText="Enregistrer" cancelText="Annuler" width={680} mask={{ closable: !saving }} closable={!saving} keyboard={!saving}>
    {error && <Alert title={error} type="error" showIcon className="form-alert" />}
    <Form form={form} layout="vertical" disabled={saving} initialValues={product ?? { kind: "RETAIL", unit: "pièce", active: true, lowStockThreshold: "0" }}>
      <Form.Item name="name" label="Nom du produit" rules={[{ required: true }]}><Input maxLength={150} /></Form.Item>
      <div className="buvette-form-grid"><Form.Item name="kind" label="Type" rules={[{ required: true }]}><Select options={[{ value: "RETAIL", label: "Destiné à la vente" }, { value: "CONSUMABLE", label: "Consommable du centre" }]} /></Form.Item><Form.Item name="categoryId" label="Catégorie" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" options={categories.map(row => ({ value: row.id, label: row.name }))} /></Form.Item></div>
      <div className="buvette-inline"><Input aria-label="Nouvelle catégorie" placeholder="Nouvelle catégorie" value={category} onChange={event => setCategory(event.target.value)} maxLength={100} disabled={saving} /><Button disabled={saving || !category.trim()} onClick={() => void createCategory()}>Créer la catégorie</Button></div>
      <div className="buvette-form-grid"><Form.Item name="unit" label="Unité" rules={[{ required: true }]}><Input placeholder="pièce, paquet, ramette…" maxLength={40} disabled={saving || Boolean(product?.lots.length)} /></Form.Item><Form.Item name="lowStockThreshold" label="Alerte de stock faible" rules={[{ required: true }]}><Input inputMode="decimal" /></Form.Item></div>
      {kind === "RETAIL" && <Form.Item name="salePrice" label="Prix de vente unitaire (DT)" rules={[{ required: true }]}><Input inputMode="decimal" suffix="DT" /></Form.Item>}
      <Form.Item name="description" label="Description / commentaire"><Input.TextArea maxLength={2000} rows={2} /></Form.Item>
      <Form.Item name="active" label="Produit actif" valuePropName="checked"><Switch checkedChildren="Oui" unCheckedChildren="Non" /></Form.Item>
      <p className="muted">La quantité et la valeur du stock proviennent des lots. Le prix actuel ne change pas les ventes déjà enregistrées.</p>
    </Form>
  </Modal>;
}
