"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Alert, App, Button, Card, DatePicker, Descriptions, Drawer, Empty, Form, Input, Modal, Select, Space, Spin, Table, Tag } from "antd";
import { DeleteOutlined, EditOutlined, PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import { apiRequest } from "@/lib/api-client";
import { createIdempotencyKey } from "@/lib/idempotency-key";
import { tunisDate } from "@/lib/dates";
import { formatMoney } from "@/lib/format";
import { operationLabels, operationKinds, lossReasons, type BuvetteOverview, type BuvetteProductRow, type OperationKind, type OperationRow } from "@/types/buvette";
import { buvetteSections, sectionKind, statusLabels, quantityLabel, type BuvetteSection } from "./shared";
import { ProductForm } from "./product-form";
import { OperationForm } from "./operation-form";
import { BuvetteCharts } from "./charts";
import { HistoryTable, OperationDetails } from "./history";
import "./buvette.css";

type Filters = { from: string; to: string; kind: string; state: string; productId: string; userId: string; reason: string; q: string; page: number; cashPage: number };
const statusColor = { AVAILABLE: "green", LOW: "orange", EMPTY: "red", INACTIVE: "default" };
function RateForm({ data, onClose, onSaved }: { data: BuvetteOverview; onClose: () => void; onSaved: () => Promise<void> }) {
  const [blackWhite, setBlackWhite] = useState(data.rates.find(row => row.kind === "BLACK_WHITE")?.price ?? ""), [color, setColor] = useState(data.rates.find(row => row.kind === "COLOR")?.price ?? "");
  const [saving, setSaving] = useState(false), [error, setError] = useState<string | null>(null);
  const busy = useRef(false), command = useRef<{ signature: string; key: string } | null>(null);
  async function save() {
    if (busy.current) return;
    busy.current = true; setSaving(true); setError(null);
    try {
      const input = { blackWhite: blackWhite.replace(",", "."), color: color.replace(",", ".") }, signature = JSON.stringify(input);
      if (command.current?.signature !== signature) command.current = { signature, key: createIdempotencyKey() };
      await apiRequest("/api/buvette/rates", { method: "PATCH", body: JSON.stringify({ ...input, idempotencyKey: command.current.key }) });
      onClose(); await onSaved();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Les tarifs n’ont pas pu être enregistrés."); }
    finally { busy.current = false; setSaving(false); }
  }
  return <Modal open title="Tarifs des photocopies" onCancel={() => { if (!busy.current) onClose(); }} onOk={() => void save()} okText="Enregistrer" cancelText="Annuler" confirmLoading={saving} mask={{ closable: !saving }} closable={!saving} keyboard={!saving}>
    {error && <Alert type="error" showIcon title={error} className="form-alert" />}<Form layout="vertical" disabled={saving}><Form.Item label="Noir et blanc · prix par page (DT)" required><Input inputMode="decimal" value={blackWhite} onChange={event => setBlackWhite(event.target.value)} /></Form.Item><Form.Item label="Couleur · prix par page (DT)" required><Input inputMode="decimal" value={color} onChange={event => setColor(event.target.value)} /></Form.Item></Form><p className="muted">Les nouveaux tarifs s’appliquent aux prochaines photocopies. Les opérations existantes conservent leur prix historique.</p>
  </Modal>;
}

export function BuvetteView({ initialData, section = "" }: { initialData: BuvetteOverview; section?: BuvetteSection }) {
  const [data, setData] = useState(initialData), [loading, setLoading] = useState(false), [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>({ from: initialData.from, to: initialData.to, kind: sectionKind[section] ?? "", state: "", productId: "", userId: "", reason: "", q: "", page: 1, cashPage: 1 });
  const [draft, setDraft] = useState<{ kind: OperationKind; productId?: string; original?: OperationRow } | null>(null), [product, setProduct] = useState<BuvetteProductRow | "new" | null>(null), [rates, setRates] = useState(false), [selected, setSelected] = useState<OperationRow | null>(null), [lotProduct, setLotProduct] = useState<BuvetteProductRow | null>(null);
  const [stockQuery, setStockQuery] = useState(""), [stockType, setStockType] = useState("all");
  const sequence = useRef(0), mounted = useRef(true);
  const { message } = App.useApp();
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function load(next = filters) {
    const current = ++sequence.current; setLoading(true); setError(null); setFilters(next);
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(next)) if (value !== "") query.set(key, String(value));
    try { const result = await apiRequest<BuvetteOverview>(`/api/buvette?${query}`); if (mounted.current && current === sequence.current) { setData(result); setFilters(next); } }
    catch (cause) { if (mounted.current && current === sequence.current) setError(cause instanceof Error ? cause.message : "La buvette n’a pas pu être chargée."); }
    finally { if (mounted.current && current === sequence.current) setLoading(false); }
  }
  function filter(change: Partial<Filters>) { void load({ ...filters, page: 1, cashPage: 1, ...change }); }
  async function saved() { setSelected(null); await load(); }
  async function openOperation(id: string) {
    try { setSelected(await apiRequest<OperationRow>(`/api/buvette/operations/${id}`)); }
    catch (cause) { message.error(cause instanceof Error ? cause.message : "Les détails ne sont pas disponibles."); }
  }
  function preset(value: string) {
    const today = tunisDate();
    let start = today.startOf("month"), end = today;
    if (value === "today") start = today.startOf("day");
    if (value === "week") start = today.startOf("day").subtract((today.day() + 6) % 7, "day");
    if (value === "previous") { start = today.subtract(1, "month").startOf("month"); end = start.endOf("month"); }
    if (value === "year") start = today.startOf("year");
    if (value === "all") start = tunisDate("1900-01-01T12:00:00+01:00");
    filter({ from: start.format("YYYY-MM-DD"), to: end.format("YYYY-MM-DD") });
  }
  const stats = data.statistics;
  const visibleProducts = data.products.filter(row => (stockType === "all" || row.kind === stockType) && `${row.name} ${row.categoryName}`.toLocaleLowerCase("fr").includes(stockQuery.toLocaleLowerCase("fr")));
  const heading = buvetteSections.find(item => item.key === section)?.label ?? "Tableau de bord";
  return <div className="buvette-page">
    <div className="page-heading"><div><span className="eyebrow">BUVETTE ET PHOTOCOPIES</span><h1>{heading}</h1><p>Stock, encaissements et dépenses · caisse indépendante des paiements des professeurs.</p></div><Space wrap><Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>Actualiser</Button><Button type="primary" onClick={() => setDraft({ kind: "SALE" })}>Vente rapide</Button><Button onClick={() => setDraft({ kind: "COPY" })} disabled={data.rates.length < 2}>Photocopies</Button></Space></div>
    <nav className="buvette-navigation" aria-label="Sections de la buvette">{buvetteSections.map(item => <Link key={item.key} href={`/buvette${item.key ? `/${item.key}` : ""}`} className={section === item.key ? "active" : ""} aria-current={section === item.key ? "page" : undefined}>{item.label}</Link>)}</nav>
    {error && <Alert type="error" showIcon title={error} className="form-alert" action={<Button onClick={() => void load()}>Réessayer</Button>} />}
    <div className="buvette-current"><Card><span>Caisse actuelle · toutes périodes</span><strong className={data.currentCash.startsWith("-") ? "buvette-negative" : "buvette-positive"}>{formatMoney(data.currentCash)}</strong></Card><Card><span>Stock destiné à la vente · actuel</span><strong>{formatMoney(data.retailStock)}</strong></Card><Card><span>Stock des consommables · actuel</span><strong>{formatMoney(data.consumableStock)}</strong></Card></div>
    <div className="buvette-period"><Select aria-label="Période des statistiques" placeholder="Choisir une période" style={{ minWidth: 185 }} onChange={preset} options={[{ value: "today", label: "Aujourd’hui" }, { value: "week", label: "Cette semaine" }, { value: "month", label: "Ce mois" }, { value: "previous", label: "Mois précédent" }, { value: "year", label: "Cette année" }, { value: "all", label: "Depuis le début" }]} /><DatePicker.RangePicker allowClear={false} format="DD/MM/YYYY" value={[tunisDate(`${filters.from}T12:00:00+01:00`), tunisDate(`${filters.to}T12:00:00+01:00`)]} onChange={values => { if (values?.[0] && values[1]) filter({ from: values[0].format("YYYY-MM-DD"), to: values[1].format("YYYY-MM-DD") }); }} /><span>Statistiques et historiques du {tunisDate(`${data.from}T12:00:00+01:00`).format("DD/MM/YYYY")} au {tunisDate(`${data.to}T12:00:00+01:00`).format("DD/MM/YYYY")}</span></div>
    <Spin spinning={loading}>
      {section === "" && <>
        <div className="buvette-counters"><Tag color="green">{data.available} produit(s) disponible(s)</Tag><Tag color="orange">{data.low} en stock faible</Tag><Tag color="red">{data.empty} terminé(s)</Tag></div>
        {data.low > 0 && <Alert type="warning" showIcon title="Des produits nécessitent un réapprovisionnement." className="form-alert" action={<Link href="/buvette/stock">Consulter le stock</Link>} />}
        <div className="buvette-metrics">{[
          ["Achats totaux", stats.purchases], ["Ventes de produits", stats.sales], ["Photocopies", stats.copies], ["Chiffre d’affaires total", stats.revenue], ["Coût des marchandises vendues", stats.cogs], ["Dépenses de consommables", stats.consumables], ["Autres dépenses", stats.expenses], ["Pertes de marchandises", stats.retailLoss], ["Pertes de consommables · déjà dépensées", stats.consumableLoss], ["Valeur totale des pertes", stats.losses], ["Bénéfice brut", stats.grossProfit], ["Bénéfice net", stats.netProfit], ["Caisse au début de période", stats.openingBalance], ["Caisse à la fin de période", stats.closingBalance],
        ].map(([label, value]) => <Card key={label}><span>{label}</span><strong className={value.startsWith("-") ? "buvette-negative" : ""}>{formatMoney(value)}</strong></Card>)}</div>
        <p className="muted">Bénéfice net = chiffre d’affaires − coût des produits vendus − achats de consommables − dépenses diverses − pertes de marchandises. Les apports, retraits et soldes initiaux ne sont pas du chiffre d’affaires. Les achats de marchandises non vendues restent en stock.</p>
        <BuvetteCharts data={data} />
      </>}
      {section === "stock" && <Card title="Catalogue et stock actuel" extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => setProduct("new")}>Nouveau produit</Button>}>
        <div className="table-toolbar"><Input.Search placeholder="Rechercher un produit ou une catégorie" allowClear style={{ maxWidth: 360 }} value={stockQuery} onChange={event => setStockQuery(event.target.value)} /><Select value={stockType} onChange={setStockType} aria-label="Type de stock" options={[{ value: "all", label: "Tous les produits" }, { value: "RETAIL", label: "Destinés à la vente" }, { value: "CONSUMABLE", label: "Consommables du centre" }]} /></div>
        <Table<BuvetteProductRow> rowKey="id" dataSource={visibleProducts} scroll={{ x: 1550 }} pagination={{ defaultPageSize: 15 }} columns={[
          { title: "Produit", dataIndex: "name", render: (value: string, row) => <Button type="link" onClick={() => setLotProduct(row)}>{value}</Button> }, { title: "Catégorie", dataIndex: "categoryName" }, { title: "Type", render: (_, row) => row.kind === "RETAIL" ? "Vente" : "Consommable" },
          { title: "Quantité", dataIndex: "quantity", sorter: (a, b) => Number(a.quantity) - Number(b.quantity), render: (value: string, row) => `${quantityLabel(value)} ${row.unit}` }, { title: "Prix de vente", dataIndex: "salePrice", render: (value: string | null) => value ? formatMoney(value) : "—" },
          { title: "Coût moyen en stock", dataIndex: "averageCost", render: formatMoney }, { title: "Valeur du stock", dataIndex: "value", render: formatMoney }, { title: "Seuil d’alerte", dataIndex: "lowStockThreshold", render: quantityLabel },
          { title: "Statut", render: (_, row) => <Tag color={statusColor[row.status]}>{statusLabels[row.status]}</Tag> },
          { title: "Actions", width: 360, render: (_, row) => <Space wrap><Button size="small" icon={<EditOutlined />} onClick={() => setProduct(row)}>Modifier</Button><Button size="small" disabled={!row.active} onClick={() => setDraft({ kind: "PURCHASE", productId: row.id })}>Réapprovisionner</Button><Button size="small" disabled={!row.active || row.lots.length > 0} onClick={() => setDraft({ kind: "INITIAL_STOCK", productId: row.id })}>Stock initial</Button>{row.kind === "CONSUMABLE" && <Button size="small" disabled={!row.active || row.status === "EMPTY"} onClick={() => setDraft({ kind: "CONSUMPTION", productId: row.id })}>Consommer</Button>}<Button size="small" danger icon={<DeleteOutlined />} disabled={!row.active || row.status === "EMPTY"} onClick={() => setDraft({ kind: "LOSS", productId: row.id })}>Perte</Button></Space> },
        ]} locale={{ emptyText: <Empty description="Créez vos premiers produits et catégories, puis saisissez le stock initial ou un achat." /> }} />
      </Card>}
      {section === "achats" && <Card title="Achats et réapprovisionnements" extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => setDraft({ kind: "PURCHASE" })}>Enregistrer un achat</Button>}><p>Ajoutez plusieurs marchandises ou consommables. Chaque ligne conserve son lot, sa quantité et son coût. L’achat constitue une sortie de caisse.</p></Card>}
      {section === "ventes" && <Card title="Ventes en espèces" extra={<Button type="primary" onClick={() => setDraft({ kind: "SALE" })}>Enregistrer une vente</Button>}><p>Les consommables ne sont pas proposés à la vente. Le stock est vérifié au moment de l’encaissement.</p></Card>}
      {section === "photocopies" && <Card title="Photocopies" extra={<Button onClick={() => setRates(true)}>Configurer les tarifs</Button>}>
        {data.rates.length < 2 && <Alert type="info" showIcon title="Configurez les prix noir et blanc et couleur avant la première opération." className="form-alert" />}
        <Descriptions items={[{ key: "bw", label: "Tarif noir et blanc", children: data.rates.find(row => row.kind === "BLACK_WHITE") ? formatMoney(data.rates.find(row => row.kind === "BLACK_WHITE")!.price) : "À définir" }, { key: "color", label: "Tarif couleur", children: data.rates.find(row => row.kind === "COLOR") ? formatMoney(data.rates.find(row => row.kind === "COLOR")!.price) : "À définir" }, { key: "bwr", label: "Revenus noir et blanc · période", children: formatMoney(stats.blackWhite) }, { key: "cr", label: "Revenus couleur · période", children: formatMoney(stats.color) }]} />
        <Button type="primary" disabled={data.rates.length < 2} onClick={() => setDraft({ kind: "COPY" })}>Encaisser des photocopies</Button><p className="muted">Les achats de papier, encre et toner figurent dans les consommables. Leur consommation se déclare manuellement depuis Stock.</p>
      </Card>}
      {section === "pertes" && <Card title="Pertes et produits défectueux" extra={<Button danger icon={<DeleteOutlined />} onClick={() => setDraft({ kind: "LOSS" })}>Déclarer une perte</Button>}><p>La valeur perdue suit les lots FIFO et ne crée aucune nouvelle sortie de caisse. Les consommables déjà comptabilisés à l’achat ne sont pas déduits une seconde fois du bénéfice.</p></Card>}
      {section === "caisse" && <>
        <Card title="Mouvements de caisse"><Space wrap><Button disabled={data.hasOpeningCash} onClick={() => setDraft({ kind: "OPENING_CASH" })}>Saisir le solde initial</Button><Button type="primary" onClick={() => setDraft({ kind: "CASH_IN" })}>Ajouter de l’argent</Button><Button onClick={() => setDraft({ kind: "CASH_OUT" })}>Retirer de l’argent</Button><Button danger onClick={() => setDraft({ kind: "EXPENSE" })}>Enregistrer une dépense</Button></Space><p className="muted">Un retrait n’est pas une dépense commerciale. Le solde est calculé à partir des mouvements ; les corrections exigent un motif et restent dans l’historique.</p><Descriptions items={[{ key: "start", label: "Solde de début de période", children: formatMoney(stats.openingBalance) }, { key: "end", label: "Solde de fin de période", children: formatMoney(stats.closingBalance) }]} />
          <Table rowKey="id" dataSource={data.cash.items} scroll={{ x: 1080 }} pagination={{ current: data.cash.page, total: data.cash.total, pageSize: 20, showSizeChanger: false, onChange: page => filter({ cashPage: page }) }} columns={[
            { title: "Date · Tunis", dataIndex: "occurredAt", render: (value: string) => tunisDate(value).format("DD/MM/YYYY HH:mm") }, { title: "Description", dataIndex: "description" }, { title: "Entrée", render: (_, row) => row.amount.startsWith("-") ? "—" : <span className="buvette-positive">{formatMoney(row.amount)}</span> }, { title: "Sortie", render: (_, row) => row.amount.startsWith("-") ? <span className="buvette-negative">{formatMoney(row.amount.slice(1))}</span> : "—" }, { title: "Solde après opération", dataIndex: "balance", render: formatMoney }, { title: "Utilisateur", dataIndex: "adminName" }, { title: "", render: (_, row) => row.operationId ? <Button onClick={() => void openOperation(row.operationId!)}>Détails</Button> : <Tag>Contre-écriture</Tag> },
          ]} />
        </Card>
      </>}
      <Card title="Historique des opérations" className="buvette-history"><div className="table-toolbar">
        <Select aria-label="Type d’opération" allowClear placeholder="Tous les types" value={filters.kind || undefined} onChange={value => filter({ kind: value ?? "" })} style={{ minWidth: 175 }} options={operationKinds.map(value => ({ value, label: operationLabels[value] }))} />
        <Select aria-label="État de l’opération" allowClear placeholder="Tous les états" value={filters.state || undefined} onChange={value => filter({ state: value ?? "" })} options={[{ value: "ACTIVE", label: "Validées" }, { value: "VOIDED", label: "Annulées ou remplacées" }]} style={{ minWidth: 190 }} />
        <Select aria-label="Produit de l’historique" allowClear showSearch optionFilterProp="label" placeholder="Tous les produits" value={filters.productId || undefined} onChange={value => filter({ productId: value ?? "" })} style={{ minWidth: 180 }} options={data.products.map(row => ({ value: row.id, label: row.name }))} />
        <Select aria-label="Utilisateur" allowClear placeholder="Tous les utilisateurs" value={filters.userId || undefined} onChange={value => filter({ userId: value ?? "" })} options={data.users.map(row => ({ value: row.id, label: row.name }))} style={{ minWidth: 180 }} />
        {section === "pertes" && <Select aria-label="Motif de la perte" allowClear placeholder="Tous les motifs" style={{ minWidth: 180 }} value={filters.reason || undefined} onChange={value => filter({ reason: value ?? "" })} options={Object.entries(lossReasons).map(([value, label]) => ({ value, label }))} />}
        <Input.Search aria-label="Recherche dans l’historique" placeholder="Produit, fournisseur, commentaire…" allowClear style={{ maxWidth: 300 }} onSearch={q => filter({ q })} />
      </div><HistoryTable history={data.history} onPage={page => filter({ page })} onOpen={id => void openOperation(id)} /></Card>
    </Spin>
    {product && <ProductForm data={data} product={product === "new" ? undefined : product} onClose={() => setProduct(null)} onSaved={async () => { await saved(); }} />}
    {draft && <OperationForm data={data} {...draft} onClose={() => setDraft(null)} onSaved={saved} />}
    {rates && <RateForm data={data} onClose={() => setRates(false)} onSaved={saved} />}
    {selected && <OperationDetails key={selected.id} row={selected} onClose={() => setSelected(null)} onCorrect={row => { setSelected(null); setDraft({ kind: row.kind, original: row }); }} onSaved={saved} onOpen={id => void openOperation(id)} />}
    <Drawer open={Boolean(lotProduct)} onClose={() => setLotProduct(null)} title={`Lots FIFO · ${lotProduct?.name ?? ""}`} size={920}>{lotProduct && <><p className="muted">Les lots et leurs coûts initiaux restent conservés après vente, perte ou annulation. La valeur restante suit les coûts exacts au millime.</p><Table rowKey="id" dataSource={lotProduct.lots} scroll={{ x: 780 }} columns={[{ title: "Date d’entrée", dataIndex: "acquiredAt", render: (value: string) => tunisDate(value).format("DD/MM/YYYY HH:mm") }, { title: "Quantité initiale", dataIndex: "initialQuantity", render: quantityLabel }, { title: "Coût initial", dataIndex: "initialCost", render: formatMoney }, { title: "Quantité restante", dataIndex: "remainingQuantity", render: quantityLabel }, { title: "Valeur restante", dataIndex: "remainingCost", render: formatMoney }]} /></>}</Drawer>
  </div>;
}
