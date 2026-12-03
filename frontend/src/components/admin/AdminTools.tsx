'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { DEMO_MODE } from '@/lib/demo';
import { Button, Callout, Field, Panel, inputClass } from '@/components/ui/primitives';

interface Rate {
  gbpToTry: number;
  date: string | null;
  enteredBy: string | null;
  isToday: boolean;
}

interface Email {
  id: string;
  to: string;
  subject: string;
  link: string | null;
  sentAt: string;
}

interface Backup {
  name: string;
  sizeBytes: number;
}

const EMPTY_TENANT = { name: '', city: '', taxNo: '', plan: 'PRO', managerEmail: '' };

/** Platform administrator tools: exchange rate (REQ-5.5), new galleries (REQ-9.1), e-mail log, backups (NFR-S3) */
export const AdminTools: React.FC<{ onChanged: () => void }> = ({ onChanged }) => {
  const { token, lang, pushToast, bumpDataVersion, dataVersion } = useApp();
  const tr = lang === 'tr';
  const [rate, setRate] = useState<Rate | null>(null);
  const [rateInput, setRateInput] = useState('');
  const [tenant, setTenant] = useState(EMPTY_TENANT);
  const [emails, setEmails] = useState<Email[]>([]);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!token) return;
    apiFetch<Rate>('/api/exchange-rate').then((r) => {
      setRate(r);
      setRateInput(String(r.gbpToTry));
    }).catch(() => {});
    if (DEMO_MODE) {
      apiFetch<{ emails: Email[] }>('/api/admin/emails', { token }).then((r) => setEmails(r.emails)).catch(() => {});
    }
    apiFetch<{ backups: Backup[] }>('/api/admin/backups', { token }).then((r) => setBackups(r.backups)).catch(() => {});
  }, [token]);

  useEffect(load, [load, dataVersion]);

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await action();
      pushToast(success, undefined, 'success');
      load();
      onChanged();
      bumpDataVersion();
      return true;
    } catch (err) {
      pushToast(tr ? 'İşlem başarısız' : 'Action failed', (err as Error).message, 'danger');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveRate = (e: React.FormEvent) => {
    e.preventDefault();
    run(
      () => apiFetch('/api/admin/exchange-rate', { method: 'POST', token, body: { gbpToTry: Number(rateInput) } }),
      tr ? 'Kur kaydedildi' : 'Exchange rate saved'
    );
  };

  const createTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await run(
      () => apiFetch('/api/admin/tenants', { method: 'POST', token, body: tenant }),
      tr ? 'Galeri oluşturuldu, yönetici davet edildi' : 'Gallery created and manager invited'
    );
    if (ok) setTenant(EMPTY_TENANT);
  };

  const text = (key: keyof typeof EMPTY_TENANT, label: string, type = 'text') => (
    <Field label={label} htmlFor={`tenant-${key}`}>
      <input
        id={`tenant-${key}`}
        type={type}
        required
        value={tenant[key]}
        onChange={(e) => setTenant({ ...tenant, [key]: e.target.value })}
        className={inputClass}
      />
    </Field>
  );

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <Panel title={tr ? 'Yeni galeri' : 'New gallery'} meta="REQ-9.1">
        <form onSubmit={createTenant} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {text('name', tr ? 'Galeri adı' : 'Gallery name')}
          {text('city', tr ? 'Şehir' : 'City')}
          {text('taxNo', tr ? 'Vergi no' : 'Tax no.')}
          <Field label="Plan" htmlFor="tenant-plan">
            <select id="tenant-plan" value={tenant.plan} onChange={(e) => setTenant({ ...tenant, plan: e.target.value })} className={inputClass}>
              {['STARTER', 'PRO', 'ENTERPRISE'].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </Field>
          {text('managerEmail', tr ? 'Yönetici e-postası' : 'Manager email', 'email')}
          <div className="flex items-end">
            <Button type="submit" variant="primary" disabled={busy} className="w-full">
              {tr ? 'Oluştur ve davet et' : 'Create and invite'}
            </Button>
          </div>
        </form>
      </Panel>

      <div className="space-y-3">
        <Panel title={tr ? 'Günlük kur' : 'Daily exchange rate'} meta="REQ-5.5">
          <form onSubmit={saveRate} className="flex items-end gap-2">
            <Field label="1 GBP = ? TRY" htmlFor="fx-rate" className="flex-1">
              <input id="fx-rate" type="number" step="0.0001" min="1" required value={rateInput} onChange={(e) => setRateInput(e.target.value)} className={inputClass} />
            </Field>
            <Button type="submit" disabled={busy}>{tr ? 'Bugün için kaydet' : 'Save for today'}</Button>
          </form>
          {rate && !rate.isToday && (
            <Callout tone="warning" className="mt-2">
              {tr ? `Bugünün kuru girilmedi. Son kayıt: ${rate.date ?? '—'}` : `No rate entered today. Last entry: ${rate.date ?? '—'}`}
            </Callout>
          )}
        </Panel>

        <Panel
          title={tr ? 'Veritabanı yedekleri' : 'Database backups'}
          meta="NFR-S3 · 02:00"
          actions={
            <Button size="sm" disabled={busy} onClick={() => run(() => apiFetch('/api/admin/backups', { method: 'POST', token }), tr ? 'Yedek alındı' : 'Backup written')}>
              {tr ? 'Şimdi yedekle' : 'Back up now'}
            </Button>
          }
        >
          {backups.length === 0 ? (
            <p className="text-xs text-[var(--ink-muted)]">{tr ? 'Henüz yedek yok.' : 'No backups yet.'}</p>
          ) : (
            <ul className="max-h-24 space-y-1 overflow-y-auto font-mono-num text-[11px]">
              {backups.map((b) => (
                <li key={b.name} className="flex justify-between gap-3">
                  <span className="truncate">{b.name}</span>
                  <span className="text-[var(--ink-muted)]">{Math.round(b.sizeBytes / 1024)} KB</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {DEMO_MODE && (
        <Panel className="lg:col-span-2" title={tr ? 'Giden e-postalar' : 'Outbound e-mail'} meta="REQ-10.2 · demo" bodyClassName="max-h-48 overflow-y-auto p-0">
          {emails.length === 0 ? (
            <p className="px-4 py-3 text-xs text-[var(--ink-muted)]">{tr ? 'Henüz e-posta yok.' : 'Nothing sent yet.'}</p>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {emails.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-1.5 text-xs">
                  <span className="w-56 truncate font-medium">{m.to}</span>
                  <span className="min-w-0 flex-1 truncate text-[var(--ink-secondary)]">{m.subject}</span>
                  {m.link && (
                    <a href={m.link} className="font-medium text-[var(--brand)] underline" target="_blank" rel="noreferrer">
                      {tr ? 'Bağlantıyı aç' : 'Open link'}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
};
