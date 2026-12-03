'use client';

import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { downloadSimplePdf } from '@/lib/pdf';
import { formatMoney } from '@/lib/i18n';
import { Button, PageHeader, Panel, inputClass } from '@/components/ui/primitives';

interface ReportSummary {
  kpis: {
    vehiclesSold: number;
    salesVolumeGbp: number;
    inspections: number;
    sellThroughRate: number;
    avgFinalVsAiPct: number;
    p99BidLatencyMs: number;
  };
  period: { from: string; to: string };
  monthly: { month: string; inspected: number; sold: number }[];
  damageBreakdown: { type: string; percentage: number; count: number }[];
  latencyBuckets: { range: string; pct: number }[];
}

export const ReportsPage: React.FC = () => {
  const { token, lang, currency, exchangeRate, dataVersion, pushToast } = useApp();
  const tr = lang === 'tr';
  const [data, setData] = useState<ReportSummary | null>(null);

  const [preset, setPreset] = useState<'30d' | '90d' | '6m' | 'custom'>('6m');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  // REQ-8.3: reports for a selected period
  useEffect(() => {
    if (!token) return;
    const query = new URLSearchParams();
    if (preset === '30d' || preset === '90d') {
      const from = new Date(Date.now() - (preset === '30d' ? 30 : 90) * 86400000);
      query.set('from', from.toISOString().slice(0, 10));
    } else if (preset === 'custom') {
      if (!customFrom || !customTo || customTo < customFrom) return;
      query.set('from', customFrom);
      query.set('to', customTo);
    }
    apiFetch<ReportSummary>(`/api/reports/summary?${query}`, { token })
      .then(setData)
      .catch((err) => pushToast('Report failed', (err as Error).message, 'danger'));
  }, [token, preset, customFrom, customTo, dataVersion, pushToast]);

  const exportCsv = () => {
    if (!data) return;
    const rows = [
      ['Month', 'Vehicles Inspected', 'Vehicles Sold'],
      ...data.monthly.map((m) => [m.month, String(m.inspected), String(m.sold)]),
    ];
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'drivehub-analytics-report.csv';
    a.click();
    URL.revokeObjectURL(url);
    pushToast('CSV Exported', 'drivehub-analytics-report.csv downloaded (REQ-8.4)', 'success');
  };

  const exportPdf = () => {
    if (!data) return;
    downloadSimplePdf({
      filename: 'drivehub-analytics-report.pdf',
      title: 'Executive Fleet & Auction Analytics Report',
      subtitle: 'North Cyprus Multi-Tenant Telemetry & AI Valuation Performance (UC12)',
      badge: `${data.period.from} - ${data.period.to}`,
      highlightLabel: 'AUCTION SELL-THROUGH RATE & VALUATION ACCURACY',
      highlightValue: `${data.kpis.sellThroughRate}% Sell-Through | ${data.kpis.avgFinalVsAiPct}% Final/AI`,
      sections: [
        {
          heading: 'Key Performance Indicators',
          rows: [
            { label: 'Vehicles Sold', value: `${data.kpis.vehiclesSold} (GBP ${data.kpis.salesVolumeGbp.toLocaleString('en-GB')})` },
            { label: 'Inspections', value: String(data.kpis.inspections) },
            { label: 'Auction Sell-Through Rate', value: `${data.kpis.sellThroughRate}% (reserve met)` },
            { label: 'Avg. Final / AI Suggested Price', value: `${data.kpis.avgFinalVsAiPct}%` },
            { label: 'Bid Processing Latency (p99)', value: `${data.kpis.p99BidLatencyMs} ms (target < 15 ms)` },
          ],
        },
        {
          heading: 'Monthly Inspections vs. Sales',
          rows: data.monthly.map((m) => ({
            label: m.month,
            value: `${m.inspected} inspected | ${m.sold} sold`,
          })),
        },
        {
          heading: 'AI Exterior Damage Distribution',
          rows: data.damageBreakdown.map((d) => ({
            label: d.type,
            value: `${d.percentage}% (${d.count} detections)`,
          })),
        },
      ],
      footerLeft: 'DriveHub Platform - CMSE473 Group 17',
      footerRight: 'Exported per REQ-8.4',
    });
    pushToast(
      tr ? 'PDF İndirildi' : 'PDF Downloaded',
      'drivehub-analytics-report.pdf',
      'success'
    );
  };

  if (!data) {
    return (
      <div className="rounded-[var(--r-lg)] border border-dashed border-[var(--border-strong)] p-10 text-center text-[13px] text-[var(--ink-muted)]">
        {tr ? 'Raporlar yükleniyor…' : 'Loading reports…'}
      </div>
    );
  }

  const maxInspected = Math.max(1, ...data.monthly.map((m) => Math.max(m.inspected, m.sold)));
  const monthName = (key: string) =>
    new Date(`${key}-01T00:00:00`).toLocaleDateString(tr ? 'tr-TR' : 'en-GB', { month: 'short' });
  const kpis = [
    { label: tr ? 'Satılan araç' : 'Vehicles sold', value: String(data.kpis.vehiclesSold), sub: formatMoney(data.kpis.salesVolumeGbp, currency, exchangeRate) },
    { label: tr ? 'İhale satış oranı' : 'Auction sell-through', value: `${data.kpis.sellThroughRate}%`, sub: tr ? 'rezervi karşılayan' : 'reserve met' },
    { label: tr ? 'Satış / AI fiyatı' : 'Final vs AI price', value: `${data.kpis.avgFinalVsAiPct}%`, sub: tr ? 'değerleme isabeti' : 'valuation accuracy' },
    { label: tr ? 'Teklif gecikmesi (p99)' : 'Bid latency (p99)', value: `${data.kpis.p99BidLatencyMs} ms`, sub: tr ? 'hedef < 15 ms' : 'target < 15 ms' },
  ];

  return (
    <div className="flex flex-col gap-3 lg:h-full">
      <PageHeader
        title={tr ? 'Raporlar' : 'Reports'}
        description={
          tr
            ? 'Satış performansı, değerleme isabeti, hasar dağılımı ve teklif gecikmesi.'
            : 'Sales performance, valuation accuracy, damage mix and bid latency.'
        }
        actions={
          <div className="no-print flex flex-wrap items-center gap-2">
            <select
              aria-label={tr ? 'Rapor dönemi' : 'Report period'}
              value={preset}
              onChange={(e) => setPreset(e.target.value as typeof preset)}
              className={`${inputClass} w-36`}
            >
              <option value="30d">{tr ? 'Son 30 gün' : 'Last 30 days'}</option>
              <option value="90d">{tr ? 'Son 90 gün' : 'Last 90 days'}</option>
              <option value="6m">{tr ? 'Son 6 ay' : 'Last 6 months'}</option>
              <option value="custom">{tr ? 'Özel aralık' : 'Custom range'}</option>
            </select>
            {preset === 'custom' && (
              <>
                <input type="date" aria-label={tr ? 'Başlangıç' : 'From'} value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className={`${inputClass} w-36`} />
                <input type="date" aria-label={tr ? 'Bitiş' : 'To'} value={customTo} onChange={(e) => setCustomTo(e.target.value)} className={`${inputClass} w-36`} />
              </>
            )}
            <Button onClick={exportCsv}>
              <Download className="h-4 w-4" />
              CSV
            </Button>
            <Button variant="primary" onClick={exportPdf}>
              <Download className="h-4 w-4" />
              {tr ? 'PDF İndir' : 'Download PDF'}
            </Button>
          </div>
        }
      />

      <dl className="grid shrink-0 grid-cols-2 overflow-hidden rounded-[var(--r-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] xl:grid-cols-4">
        {kpis.map((k, i) => (
          <div
            key={k.label}
            className={`border-[var(--border-subtle)] px-4 py-2.5 ${i % 2 === 1 ? 'border-l' : ''} ${
              i >= 2 ? 'border-t xl:border-t-0' : ''
            } ${i === 2 ? 'xl:border-l' : ''}`}
          >
            <dt className="text-xs text-[var(--ink-secondary)]">{k.label}</dt>
            <dd className="mt-1 font-mono-num text-lg font-medium leading-none tracking-tight">{k.value}</dd>
            <div className="mt-1 text-[11px] text-[var(--ink-muted)]">{k.sub}</div>
          </div>
        ))}
      </dl>

      <div className="grid grid-cols-1 gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-12 lg:grid-rows-[minmax(0,1fr)]">
        <Panel
          className="lg:col-span-7"
          bodyClassName="flex min-h-0 flex-1 flex-col p-4"
          title={tr ? 'Aylık ekspertiz ve satış' : 'Inspected vs sold per month'}
          actions={
            <div className="flex items-center gap-3 text-[11px] text-[var(--ink-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px] bg-[var(--bar-muted)]" />
                {tr ? 'Ekspertiz' : 'Inspected'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px] bg-[var(--brand)]" />
                {tr ? 'Satış' : 'Sold'}
              </span>
            </div>
          }
        >
          <div className="flex h-48 items-end pt-4 lg:h-auto lg:min-h-[8rem] lg:flex-1 justify-between gap-3 border-b border-[var(--border-strong)]">
            {data.monthly.map((m) => (
              <div key={m.month} className="group flex h-full flex-1 flex-col items-center justify-end">
                <div className="flex h-full w-full items-end justify-center gap-1">
                  <div
                    style={{ height: `${(m.inspected / maxInspected) * 100}%` }}
                    className="relative w-4 rounded-t-[2px] bg-[var(--bar-muted)] sm:w-6"
                    title={`${monthName(m.month)}: ${m.inspected}`}
                  >
                    <span className="absolute -top-4 left-1/2 -translate-x-1/2 font-mono-num text-[10px] text-[var(--ink-muted)] opacity-0 transition-opacity group-hover:opacity-100">
                      {m.inspected}
                    </span>
                  </div>
                  <div
                    style={{ height: `${(m.sold / maxInspected) * 100}%` }}
                    className="relative w-4 rounded-t-[2px] bg-[var(--brand)] sm:w-6"
                    title={`${monthName(m.month)}: ${m.sold}`}
                  >
                    <span className="absolute -top-4 left-1/2 -translate-x-1/2 font-mono-num text-[10px] text-[var(--brand)] opacity-0 transition-opacity group-hover:opacity-100">
                      {m.sold}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-2 flex justify-between gap-3">
            {data.monthly.map((m) => (
              <span key={m.month} className="flex-1 text-center font-mono-num text-[11px] text-[var(--ink-muted)]">
                {monthName(m.month)}
              </span>
            ))}
          </div>
        </Panel>

        <div className="space-y-3 lg:col-span-5 lg:min-h-0 lg:overflow-y-auto">
          <Panel title={tr ? 'En sık hasar türleri' : 'Most common damage types'}>
            <ul className="space-y-2">
              {data.damageBreakdown.map((d) => (
                <li key={d.type}>
                  <div className="flex justify-between text-xs">
                    <span className="font-medium capitalize">{d.type.toLowerCase()}</span>
                    <span className="font-mono-num text-[var(--ink-secondary)]">
                      {d.percentage}% <span className="text-[var(--ink-muted)]">· {d.count}</span>
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--bg-surface-subtle)]">
                    <div style={{ width: `${d.percentage}%` }} className="h-full rounded-full bg-[var(--ink-primary)]" />
                  </div>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title={tr ? 'Teklif gecikmesi dağılımı' : 'Bid latency distribution'} meta="LOG-2" bodyClassName="p-0">
            <dl className="grid grid-cols-4 divide-x divide-[var(--border-subtle)] text-center">
              {data.latencyBuckets.map((b) => (
                <div key={b.range} className="px-2 py-2.5">
                  <dd className="font-mono-num text-lg font-medium">{b.pct}%</dd>
                  <dt className="mt-0.5 font-mono-num text-[10px] text-[var(--ink-muted)]">{b.range}</dt>
                </div>
              ))}
            </dl>
          </Panel>
        </div>
      </div>
    </div>
  );
};
