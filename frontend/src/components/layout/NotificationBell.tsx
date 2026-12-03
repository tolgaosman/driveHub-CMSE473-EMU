'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Bell, Settings2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useAuctionSocket } from '@/lib/realtime';
import { useDismiss } from '@/components/ui/useDismiss';

interface AppNotification {
  id: string;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string;
}

const OPTIONAL: { type: string; en: string; tr: string }[] = [
  { type: 'AI_REPORT_READY', en: 'Inspection report ready', tr: 'Ekspertiz raporu hazır' },
  { type: 'AUCTION_STARTED', en: 'Auction started', tr: 'İhale başladı' },
  { type: 'OUTBID', en: 'Outbid', tr: 'Teklifim geçildi' },
];

function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}

/** REQ-10.1 / REQ-10.3: in-app notifications and their preferences */
export const NotificationBell: React.FC = () => {
  const { token, lang, dataVersion } = useApp();
  const tr = lang === 'tr';
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [prefs, setPrefs] = useState<Record<string, boolean>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    setSettings(false);
  }, []);
  useDismiss(rootRef, open, close);

  const load = useCallback(() => {
    if (!token) return;
    apiFetch<{ notifications: AppNotification[]; unreadCount: number }>('/api/notifications', { token })
      .then((res) => {
        setItems(res.notifications);
        setUnread(res.unreadCount);
      })
      .catch(() => {});
  }, [token]);

  useEffect(() => {
    load();
    const id = window.setInterval(load, 15000);
    return () => window.clearInterval(id);
  }, [load, dataVersion]);

  useAuctionSocket(load, Boolean(token));

  const openSettings = () => {
    setSettings((s) => !s);
    apiFetch<{ preferences: Record<string, boolean> }>('/api/me/notification-preferences', { token })
      .then((res) => setPrefs(res.preferences))
      .catch(() => {});
  };

  const togglePref = (type: string) => {
    const next = { ...prefs, [type]: !prefs[type] };
    setPrefs(next);
    apiFetch('/api/me/notification-preferences', { method: 'PUT', token, body: { preferences: next } }).catch(() =>
      setPrefs(prefs)
    );
  };

  const markRead = (id: string) => {
    apiFetch(`/api/notifications/${id}/read`, { method: 'POST', token }).then(load).catch(() => {});
  };

  const markAllRead = () => {
    apiFetch('/api/notifications/read-all', { method: 'POST', token }).then(load).catch(() => {});
  };

  if (!token) return null;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-label={`${t(lang, 'notifications')} (${unread})`}
        className="relative inline-flex h-8 w-8 items-center justify-center rounded-[var(--r-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
      >
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-[var(--brand)] px-1 font-mono-num text-[10px] leading-4 text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
            className="absolute right-0 z-40 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-[var(--r-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] shadow-[var(--shadow-pop)]"
          >
            <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-2.5">
              <span className="flex-1 text-[13px] font-semibold">{t(lang, 'notifications')}</span>
              {unread > 0 && (
                <button type="button" onClick={markAllRead} className="text-[11px] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]">
                  {tr ? 'Tümünü okundu say' : 'Mark all read'}
                </button>
              )}
              <button
                type="button"
                onClick={openSettings}
                aria-label={tr ? 'Bildirim ayarları' : 'Notification settings'}
                aria-pressed={settings}
                className="rounded-[var(--r-sm)] p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
              >
                <Settings2 className="h-3.5 w-3.5" />
              </button>
            </div>

            {settings ? (
              <div className="space-y-2 px-4 py-3 text-xs">
                {OPTIONAL.map((o) => (
                  <label key={o.type} className="flex items-center justify-between gap-3">
                    <span>{o[lang]}</span>
                    <input type="checkbox" checked={prefs[o.type] ?? true} onChange={() => togglePref(o.type)} />
                  </label>
                ))}
                <p className="pt-1 text-[11px] text-[var(--ink-muted)]">
                  {tr
                    ? 'İhale sonuçları ve güvenlik bildirimleri her zaman gönderilir.'
                    : 'Auction results and security notices are always delivered.'}
                </p>
              </div>
            ) : items.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-[var(--ink-muted)]">
                {tr ? 'Henüz bildirim yok.' : 'No notifications yet.'}
              </p>
            ) : (
              <ul className="max-h-80 divide-y divide-[var(--border-subtle)] overflow-y-auto">
                {items.map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => !n.isRead && markRead(n.id)}
                      className="flex w-full gap-3 px-4 py-3 text-left text-xs hover:bg-[var(--bg-hover)]"
                    >
                      <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${n.isRead ? 'bg-transparent' : 'bg-[var(--brand)]'}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-[var(--ink-primary)]">{n.title}</span>
                        <span className="mt-0.5 block text-[var(--ink-secondary)]">{n.body}</span>
                      </span>
                      <span className="font-mono-num text-[11px] text-[var(--ink-muted)]">{ago(n.createdAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
