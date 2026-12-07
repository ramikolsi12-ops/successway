"use client";
import { Card, Empty } from "antd";
import { formatMoney } from "@/lib/format";
import type { BuvetteOverview } from "@/types/buvette";
import { fromMilli, milli, quantityLabel } from "./shared";

function Bars({ title, rows, quantity = false }: { title: string; rows: { label: string; value: string }[]; quantity?: boolean }) {
  const max = Math.max(1, ...rows.map(row => Math.abs(Number(row.value))));
  return <Card title={title} className="buvette-chart">{!rows.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Aucune activité sur cette période" /> : <div className="buvette-bars">{rows.map((row, index) => <div className="buvette-bar-row" key={`${row.label}-${index}`}><span>{row.label}</span><div className="buvette-bar-track"><div style={{ width: `${Math.abs(Number(row.value)) / max * 100}%`, background: Number(row.value) < 0 ? "#dc3545" : "#2256d8" }} /></div><strong>{quantity ? quantityLabel(row.value) : formatMoney(row.value)}</strong></div>)}</div>}</Card>;
}
export function BuvetteCharts({ data }: { data: BuvetteOverview }) {
  const stats = data.statistics;
  const moneySum = (a: string, b: string) => fromMilli(milli(a)! + milli(b)!);
  return <div className="buvette-charts">
    <Bars title="Évolution quotidienne des ventes de produits" rows={data.charts.daily.map(row => ({ label: row.date.split("-").reverse().join("/"), value: row.sales }))} />
    <Bars title="Chiffre d’affaires par mois" rows={data.charts.monthly.map(row => ({ label: row.month, value: row.revenue }))} />
    <Bars title="Bénéfice net par mois" rows={data.charts.monthly.map(row => ({ label: row.month, value: row.netProfit }))} />
    <Bars title="Revenus et dépenses payées" rows={[{ label: "Chiffre d’affaires", value: stats.revenue }, { label: "Achats et dépenses diverses", value: moneySum(stats.purchases, stats.expenses) }]} />
    <Bars title="Répartition des revenus" rows={[{ label: "Produits", value: stats.sales }, { label: "Photocopies noir et blanc", value: stats.blackWhite }, { label: "Photocopies couleur", value: stats.color }]} />
    <Bars title="Produits les plus vendus · quantités" quantity rows={data.charts.bestProducts.map(row => ({ label: row.name, value: row.quantity }))} />
    <Bars title="Évolution quotidienne des pertes" rows={data.charts.daily.map(row => ({ label: row.date.split("-").reverse().join("/"), value: row.losses }))} />
  </div>;
}
