'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Auction, Vehicle } from '@shared/contracts';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { formatMoney } from '@/lib/i18n';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Button, Panel } from '@/components/ui/primitives';

interface Row {
  auction: Auction;
  vehicle: Vehicle;
}

/** REQ-6.6: auctions that have not opened yet can still be withdrawn */
export const ScheduledAuctions: React.FC = () => {
  const { token, user, lang, currency, exchangeRate, dataVersion, bumpDataVersion, pushToast } = useApp();
  const tr = lang === 'tr';
  const [rows, setRows] = useState<Row[]>([]);
  const [target, setTarget] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!token) return;
    apiFetch<{ auctions: Row[] }>('/api/auctions', { token })
      .then((res) =>
        setRows(
          res.auctions.filter(
            (r) => r.auction.status === 'SCHEDULED' && (user?.role === 'PLATFORM_ADMIN' || r.auction.tenantId === user?.tenantId)
          )
        )
      )
      .catch(() => {});
  }, [token, user]);

  useEffect(load, [load, dataVersion]);

  const closeDialog = useCallback(() => setTarget(null), []);

  const cancel = async () => {
    if (!target || !token) return;
    setBusy(true);
    try {
      await apiFetch(`/api/auctions/${target.auction.id}/cancel`, { method: 'POST', token });
      pushToast(tr ? 'İhale iptal edildi' : 'Auction cancelled', undefined, 'info');
      bumpDataVersion();
    } catch (err) {
      pushToast(tr ? 'İptal edilemedi' : 'Could not cancel', (err as Error).message, 'danger');
    } finally {
      setBusy(false);
      setTarget(null);
    }
  };

  if (rows.length === 0) return null;

  return (
    <Panel title={tr ? 'Planlanmış ihaleler' : 'Scheduled auctions'} bodyClassName="p-0" className="shrink-0">
      <ul className="divide-y divide-[var(--border-subtle)]">
        {rows.map((row) => (
          <li key={row.auction.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-xs">
            <span className="min-w-0 flex-1 truncate font-medium">
              {row.vehicle.year} {row.vehicle.make} {row.vehicle.model}
            </span>
            <span className="font-mono-num text-[var(--ink-secondary)]">
              {new Date(row.auction.startsAt).toLocaleString(tr ? 'tr-TR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
            </span>
            <span className="font-mono-num">{formatMoney(row.auction.startPrice, currency, exchangeRate)}</span>
            <Button size="sm" variant="danger" onClick={() => setTarget(row)}>
              {tr ? 'İptal et' : 'Cancel'}
            </Button>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={target !== null}
        title={tr ? 'İhale iptal edilsin mi?' : 'Cancel this auction?'}
        message={
          target &&
          `${target.vehicle.make} ${target.vehicle.model} · ${tr ? 'araç stoğa geri döner.' : 'the vehicle returns to stock.'}`
        }
        confirmLabel={tr ? 'İhaleyi iptal et' : 'Cancel auction'}
        busy={busy}
        onConfirm={cancel}
        onCancel={closeDialog}
      />
    </Panel>
  );
};
