"use client";

import { useEffect, useState } from "react";
import { ArrowPathIcon, BanknotesIcon, ChartBarIcon, CubeIcon } from "@heroicons/react/24/outline";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { DateTime } from "luxon";
import type { OwnerPeriod } from "@/lib/ownerDashboardPeriods";

type Metrics = { sales: number; grossProfit: number | null; margin: number | null };
type Financial = {
  current: Metrics;
  previous: Metrics;
  currentRange: { label: string };
  previousRange: { label: string };
  asOf: string;
};
type Inventory = { available: number; asOf: string };
type MetricKind = "money" | "percent";

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const compactCurrency = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1,
});
const fmt = (n: number | null | undefined, kind: MetricKind = "money") =>
  n == null || !Number.isFinite(n) ? "—" : kind === "percent" ? `${n.toFixed(2)}%` : currency.format(n);
const timestamp = (iso: string) => DateTime.fromISO(iso).setZone("America/Phoenix").toFormat("MM/dd/yyyy h:mm a");
const cards = [
  { key: "sales", title: "Gross sales", icon: BanknotesIcon, kind: "money", color: "#2563eb" },
  { key: "grossProfit", title: "Gross profit", icon: ChartBarIcon, kind: "money", color: "#059669" },
  { key: "margin", title: "Gross margin", icon: ChartBarIcon, kind: "percent", color: "#7c3aed" },
] as const;
const panel = "min-w-0 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800";
const control = "rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-800 dark:text-white";

function useData<T>(url: string, refreshMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setData(null);
    (async () => {
      try {
        const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
        const payload = await res.json();
        if (!res.ok) throw new Error(payload.error || "Request failed");
        if (!controller.signal.aborted) setData(payload);
      } catch (e) {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Request failed");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [url, version]);
  useEffect(() => {
    if (!refreshMs) return;
    const update = () => setVersion(v => v + 1);
    const timer = window.setInterval(update, refreshMs);
    window.addEventListener("focus", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, [refreshMs]);
  return { data, error, loading, refresh: () => setVersion(v => v + 1) };
}

function comparison(current: number | null | undefined, previous: number | null | undefined, kind: MetricKind) {
  if (current == null || previous == null) return null;
  // Margin is compared in percentage points. Percentage growth from zero or a
  // negative base is not meaningful, so display the absolute monetary change.
  const delta = current - previous;
  if (kind === "percent") return { delta, label: `${delta > 0 ? "+" : ""}${delta.toFixed(2)} pp` };
  if (previous <= 0) return { delta, label: `${delta > 0 ? "+" : ""}${fmt(delta)}` };
  const pct = delta / previous * 100;
  return { delta, label: `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%` };
}

function ComparisonChart({ title, kind, color, current, previous, loading }: {
  title: string;
  kind: MetricKind;
  color: string;
  current: number | null | undefined;
  previous: number | null | undefined;
  loading: boolean;
}) {
  const data = [
    { period: "Previous", value: previous ?? null, color: "#94a3b8" },
    { period: "Current", value: current ?? null, color },
  ];
  const valid = data.some(d => d.value != null && Number.isFinite(d.value));
  return (
    <article className={panel}>
      <h3 className="text-base font-semibold">{title} comparison</h3>
      <div className="mt-4 h-48 w-full min-w-0 sm:h-56">
        {loading || !valid ? (
          <div className="flex h-full items-center justify-center text-sm text-gray-500 dark:text-gray-400">
            {loading ? "Loading…" : "No data available"}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="#94a3b8" strokeOpacity={0.25} strokeDasharray="3 3" />
              <XAxis dataKey="period" tick={{ fill: "#94a3b8", fontSize: 12 }} axisLine={false} tickLine={false} />
              <YAxis width={70} tick={{ fill: "#94a3b8", fontSize: 11 }} axisLine={false} tickLine={false}
                domain={[(min: number) => Math.min(0, min), (max: number) => Math.max(0, max) || 1]}
                tickFormatter={(value: number) => kind === "percent" ? `${value}%` : compactCurrency.format(value)} />
              <ReferenceLine y={0} stroke="#94a3b8" />
              <Tooltip cursor={{ fill: "#94a3b8", fillOpacity: 0.12 }}
                contentStyle={{ color: "#111827", fontSize: 12, borderRadius: 8 }}
                formatter={(value: any) => [fmt(typeof value === "number" ? value : null, kind), title]} />
              <Bar dataKey="value" maxBarSize={64} isAnimationActive={false}>
                {data.map(item => <Cell key={item.period} fill={item.color} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 border-t border-gray-200 pt-3 dark:border-gray-700">
        {data.map(item => (
          <div key={item.period} className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />{item.period}
            </div>
            <p className="mt-1 break-words text-sm font-semibold tabular-nums sm:text-base">{loading ? "…" : fmt(item.value, kind)}</p>
          </div>
        ))}
      </div>
    </article>
  );
}

export default function OwnerDashboardClient({ name }: { name: string }) {
  const today = DateTime.now().setZone("America/Phoenix").toISODate() ?? "";
  const [period, setPeriod] = useState<OwnerPeriod>("week");
  const [start, setStart] = useState(DateTime.now().setZone("America/Phoenix").startOf("week").toISODate() ?? today);
  const [end, setEnd] = useState(today);
  const [query, setQuery] = useState("period=week");
  const financial = useData<Financial>(`/api/dashboard/owner?${query}`);
  const inventory = useData<Inventory>("/api/dashboard/owner/inventory", 60000);
  const f = financial.data;
  const inv = inventory.data;
  const select = (p: OwnerPeriod) => {
    setPeriod(p);
    if (p !== "custom") setQuery(`period=${p}`);
  };
  return (
    <main className="min-w-0 flex-1 bg-gray-50 p-3 text-gray-900 dark:bg-gray-900 dark:text-white sm:p-6">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-blue-600">Sunmex · Executive overview</p>
            <h1 className="mt-1 text-3xl font-bold">Dashboard</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">Welcome back, {name}</p>
          </div>
          <button type="button" className={`${control} flex items-center gap-2`} onClick={() => { financial.refresh(); inventory.refresh(); }}>
            <ArrowPathIcon className="h-4 w-4" />Refresh
          </button>
        </header>
        <section className="space-y-3" aria-label="Financial performance">
          <div className={`${panel} flex flex-wrap items-end gap-3`}>
            <label className="flex flex-col gap-1 text-sm font-medium">Financial period
              <select className={control} value={period} onChange={e => select(e.target.value as OwnerPeriod)}>
                <option value="week">This week</option><option value="lastWeek">Last week</option>
                <option value="month">This month</option><option value="lastMonth">Last month</option>
                <option value="year">This year</option><option value="custom">Custom range</option>
              </select>
            </label>
            {period === "custom" && (
              <form className="flex flex-wrap items-end gap-3" onSubmit={e => {
                e.preventDefault();
                setQuery(new URLSearchParams({ period: "custom", startDate: start, endDate: end }).toString());
              }}>
                <label className="flex flex-col gap-1 text-sm">From<input className={control} type="date" required value={start} max={today} onChange={e => setStart(e.target.value)} /></label>
                <label className="flex flex-col gap-1 text-sm">To<input className={control} type="date" required value={end} min={start} max={today} onChange={e => setEnd(e.target.value)} /></label>
                <button className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white" type="submit">Apply</button>
              </form>
            )}
            <div className="ml-auto text-sm text-gray-500 dark:text-gray-400" aria-live="polite">
              {financial.loading ? "Loading…" : f ? <><div className="font-semibold text-gray-800 dark:text-gray-100">{f.currentRange.label}</div><div>Compared with {f.previousRange.label}</div></> : null}
            </div>
          </div>
          {financial.error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">Unable to load financial totals. Please refresh.</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {cards.map(card => {
              const v = f?.current[card.key], p = f?.previous[card.key];
              const change = comparison(v, p, card.kind);
              const tone = !change || change.delta === 0 ? "text-gray-500" : change.delta > 0 ? "text-green-700 dark:text-green-400" : "text-red-600 dark:text-red-400";
              return (
                <article key={card.key} className={panel}>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">{card.title}</h2>
                    <card.icon className="h-6 w-6 shrink-0" style={{ color: card.color }} />
                  </div>
                  <p className="mt-3 break-words text-2xl font-bold tabular-nums">{financial.loading ? "…" : fmt(v, card.kind)}</p>
                  <p className={`mt-2 text-sm font-semibold ${tone}`}>{financial.loading ? "…" : change ? `${change.label} vs previous` : "—"}</p>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Previous: {fmt(p, card.kind)}</p>
                </article>
              );
            })}
            <article className={panel} aria-label="Live Phoenix available inventory">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">Available inventory value</h2>
                <CubeIcon className="h-6 w-6 shrink-0 text-blue-600" />
              </div>
              <p className="mt-3 break-words text-2xl font-bold tabular-nums">{inventory.loading ? "…" : fmt(inv?.available)}</p>
              <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-green-700 dark:text-green-400">
                <span className="h-2 w-2 rounded-full bg-green-500" />Live
              </p>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{inventory.error ? "Unable to load inventory. Refresh to retry." : inv ? `Updated ${timestamp(inv.asOf)}` : "Available stock at cost"}</p>
            </article>
          </div>
        </section>
        <section className="space-y-3" aria-label="Period comparisons">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold">Period comparison</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">Financial totals · All warehouses</p>
          </div>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            {cards.map(card => (
              <ComparisonChart key={card.key} title={card.title} kind={card.kind} color={card.color}
                current={f?.current[card.key]} previous={f?.previous[card.key]} loading={financial.loading} />
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
