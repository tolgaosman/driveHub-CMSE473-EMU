'use client';

import React, { useEffect, useState } from 'react';
import { MANDATORY_ANGLES, MediaAsset } from '@shared/contracts';
import { useApp } from '@/context/AppContext';
import { apiFetch, authFetch } from '@/lib/api';

/** Photos sit behind the session token, so they are fetched and shown through object URLs */
export const VehiclePhotos: React.FC<{ vehicleId: string }> = ({ vehicleId }) => {
  const { token, lang } = useApp();
  const [photos, setPhotos] = useState<(MediaAsset & { src: string })[]>([]);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const urls: string[] = [];
    setPhotos([]);
    setOpen(null);

    (async () => {
      try {
        const { media } = await apiFetch<{ media: MediaAsset[] }>(`/api/vehicles/${vehicleId}/media`, { token });
        // The newest marked-up copy of each angle, or the original where there is none
        const latest = new Map<string, MediaAsset>();
        for (const asset of media) {
          const current = latest.get(asset.angle);
          if (!current || asset.kind === 'ANNOTATED' || current.kind === 'ORIGINAL') latest.set(asset.angle, asset);
        }
        const loaded = await Promise.all(
          [...latest.values()].map(async (asset) => {
            const res = await authFetch(asset.url, {}, token);
            if (!res.ok) return null;
            const src = URL.createObjectURL(await res.blob());
            urls.push(src);
            return { ...asset, src };
          })
        );
        if (!cancelled) setPhotos(loaded.filter((p): p is MediaAsset & { src: string } => p !== null));
      } catch {
        // Viewers without access to this gallery's photos simply see none
      }
    })();

    return () => {
      cancelled = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [vehicleId, token]);

  if (photos.length === 0) return null;
  const selected = photos.find((p) => p.id === open);
  const label = (angle: string) => {
    const found = MANDATORY_ANGLES.find((a) => a.id === angle);
    return found ? (lang === 'tr' ? found.labelTr : found.labelEn) : angle;
  };

  return (
    <div className="rounded-[var(--r-lg)] border border-[var(--border-subtle)] p-4">
      <div className="eyebrow">
        {lang === 'tr' ? 'Fotoğraflar' : 'Photos'} · {photos.length}
      </div>
      <div className="mt-3 grid grid-cols-4 gap-2">
        {photos.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setOpen(open === p.id ? null : p.id)}
            aria-pressed={open === p.id}
            className="overflow-hidden rounded-[var(--r-md)] border border-[var(--border-subtle)] text-left aria-pressed:border-[var(--brand)]"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.src} alt={label(p.angle)} className="h-16 w-full object-cover" />
            <span className="block truncate px-1.5 py-0.5 text-[10px] text-[var(--ink-secondary)]">{label(p.angle)}</span>
          </button>
        ))}
      </div>
      {selected && (
        <figure className="mt-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={selected.src} alt={label(selected.angle)} className="w-full rounded-[var(--r-md)]" />
          <figcaption className="mt-1 font-mono-num text-[11px] text-[var(--ink-muted)]">
            {selected.kind}
            {selected.metadata?.capturedAt && ` · ${new Date(selected.metadata.capturedAt).toLocaleString('en-GB')}`}
            {selected.metadata?.latitude !== undefined &&
              ` · ${selected.metadata.latitude.toFixed(4)}, ${selected.metadata.longitude?.toFixed(4)}`}
          </figcaption>
        </figure>
      )}
    </div>
  );
};
