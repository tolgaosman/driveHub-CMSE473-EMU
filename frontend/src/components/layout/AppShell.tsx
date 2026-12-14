'use client';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Car,
  CheckCircle2,
  Info,
  LogOut,
  Menu,
  PlusCircle,
  Radio,
  Shield,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import { Role } from '@shared/contracts';
import { RouteId, useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { t } from '@/lib/i18n';
import { LanguageMenu } from '@/components/ui/LanguageMenu';
import { NotificationBell } from '@/components/layout/NotificationBell';

interface NavItem {
  id: RouteId;
  labelKey: Parameters<typeof t>[1];
  icon: React.FC<{ className?: string }>;
  roles: Role[];
  live?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'inventory', labelKey: 'navInventory', icon: Car, roles: ['GALLERY_MANAGER', 'PLATFORM_ADMIN'] },
  { id: 'inspector', labelKey: 'navInspector', icon: Smartphone, roles: ['INSPECTOR', 'GALLERY_MANAGER', 'PLATFORM_ADMIN'] },
  { id: 'schedule', labelKey: 'navSchedule', icon: PlusCircle, roles: ['GALLERY_MANAGER', 'PLATFORM_ADMIN'] },
  { id: 'live-room', labelKey: 'navLiveRoom', icon: Radio, roles: ['DEALER', 'GALLERY_MANAGER', 'PLATFORM_ADMIN'], live: true },
  { id: 'reports', labelKey: 'navReports', icon: BarChart3, roles: ['GALLERY_MANAGER', 'PLATFORM_ADMIN'] },
  { id: 'team', labelKey: 'navTeam', icon: Users, roles: ['GALLERY_MANAGER'] },
  { id: 'admin', labelKey: 'navAdmin', icon: Shield, roles: ['PLATFORM_ADMIN'] },
];

const ROLE_LABEL: Record<Role, { en: string; tr: string }> = {
  GALLERY_MANAGER: { en: 'Gallery manager', tr: 'Galeri yöneticisi' },
  INSPECTOR: { en: 'Field inspector', tr: 'Saha eksperi' },
  DEALER: { en: 'Wholesale dealer', tr: 'Toptan alıcı' },
  PLATFORM_ADMIN: { en: 'Platform admin', tr: 'Platform yöneticisi' },
};

export const Wordmark: React.FC<{ sub?: string }> = ({ sub }) => (
  <div className="flex items-baseline gap-2">
    <span className="text-[17px] font-semibold tracking-[-0.02em] text-[var(--ink-primary)]">
      drive<span className="text-[var(--brand-text)]">hub</span>
    </span>
    {sub && <span className="hidden font-mono-num text-[10px] sm:inline uppercase tracking-wider text-[var(--ink-muted)]">{sub}</span>}
  </div>
);

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    user,
    token,
    route,
    setRoute,
    lang,
    currency,
    setCurrency,
    logout,
    toasts,
    dismissToast,
    pushToast,
  } = useApp();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [twoFaModal, setTwoFaModal] = useState<{ secret: string; otpauthUrl: string; confirmed: boolean } | null>(null);
  const [twoFaCode, setTwoFaCode] = useState('');
  const [twoFaBusy, setTwoFaBusy] = useState(false);

  const openTwoFaSetup = async () => {
    if (!token) return;
    setTwoFaBusy(true);
    try {
      const data = await apiFetch<{ secret: string; otpauthUrl: string; confirmed: boolean }>('/api/auth/2fa/setup', {
        method: 'POST',
        token,
      });
      setTwoFaModal(data);
      setTwoFaCode('');
    } catch (err) {
      pushToast(lang === 'tr' ? '2FA kurulumu açılamadı' : 'Could not load 2FA setup', (err as Error).message, 'danger');
    } finally {
      setTwoFaBusy(false);
    }
  };

  const confirmTwoFa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setTwoFaBusy(true);
    try {
      await apiFetch('/api/auth/2fa/confirm', { method: 'POST', token, body: { code: twoFaCode.trim() } });
      pushToast(lang === 'tr' ? '2FA doğrulandı' : '2FA confirmed', 'RFC 6238 TOTP active', 'success');
      setTwoFaModal(null);
      setTwoFaCode('');
    } catch (err) {
      pushToast(lang === 'tr' ? 'Kod geçersiz' : 'Invalid code', (err as Error).message, 'danger');
    } finally {
      setTwoFaBusy(false);
    }
  };

  const visibleNav = user
    ? NAV_ITEMS.filter((item) => item.roles.includes(user.role))
    : NAV_ITEMS;

  const sidebarContent = (
    <div className="flex h-full flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
      <div className="flex h-12 items-center justify-between border-b border-[var(--border-subtle)] px-5">
        <Wordmark sub="KKTC" />
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="rounded-[var(--r-sm)] p-1.5 text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4" aria-label="Primary">
        <div className="eyebrow px-2.5 pb-2">{lang === 'tr' ? 'Çalışma alanı' : 'Workspace'}</div>
        <ul className="space-y-px">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = route === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    setRoute(item.id);
                    setMobileMenuOpen(false);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex h-8 w-full items-center gap-2.5 rounded-[var(--r-md)] px-2.5 text-[13px] transition-colors duration-100 ${
                    active
                      ? 'bg-[var(--bg-sidebar-active)] font-medium text-[var(--ink-primary)] shadow-[inset_0_0_0_1px_var(--border-subtle)]'
                      : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-sidebar-hover)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {active && (
                    <span className="absolute -left-3 top-1.5 bottom-1.5 w-[2px] rounded-r bg-[var(--brand)]" />
                  )}
                  <Icon className={`h-4 w-4 ${active ? 'text-[var(--brand)]' : 'text-[var(--ink-muted)]'}`} />
                  <span className="flex-1 text-left">{t(lang, item.labelKey)}</span>
                  {item.live && (
                    <span className="flex items-center gap-1 font-mono-num text-[10px] font-medium text-[var(--danger)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--danger)]" />
                      LIVE
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      {user && (
        <div className="border-t border-[var(--border-subtle)] px-4 py-3.5">
          <div className="eyebrow">{t(lang, 'tenantLabel')}</div>
          <div className="mt-0.5 truncate text-[13px] font-medium text-[var(--ink-primary)]">{user.tenantName}</div>
          <div className="mt-3 flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-surface-subtle)] font-mono-num text-[11px] font-semibold text-[var(--ink-secondary)] ring-1 ring-[var(--border-subtle)]">
              {user.avatarInitials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium text-[var(--ink-primary)]">{user.fullName}</div>
              <div className="truncate text-[11px] text-[var(--ink-muted)]">{ROLE_LABEL[user.role][lang]}</div>
            </div>
            {(user.role === 'GALLERY_MANAGER' || user.role === 'PLATFORM_ADMIN') && (
              <button
                type="button"
                onClick={openTwoFaSetup}
                disabled={twoFaBusy}
                className="rounded-[var(--r-sm)] p-1.5 text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
                title={lang === 'tr' ? '2FA Authenticator Kurulumu' : '2FA Authenticator Setup'}
                aria-label={lang === 'tr' ? '2FA Authenticator Kurulumu' : '2FA Authenticator Setup'}
              >
                <Shield className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={logout}
              className="rounded-[var(--r-sm)] p-1.5 text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)]"
              title={t(lang, 'signOut')}
              aria-label={t(lang, 'signOut')}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );

  const toastMeta: Record<
    string,
    { icon: React.FC<{ className?: string }>; badge: string }
  > = {
    info: { icon: Info, badge: 'bg-[var(--info-bg)] text-[var(--info)] ring-1 ring-[var(--info-line)]' },
    success: { icon: CheckCircle2, badge: 'bg-[var(--success-bg)] text-[var(--success)] ring-1 ring-[var(--success-line)]' },
    warning: { icon: AlertTriangle, badge: 'bg-[var(--warning-bg)] text-[var(--warning)] ring-1 ring-[var(--warning-line)]' },
    danger: { icon: AlertCircle, badge: 'bg-[var(--danger-bg)] text-[var(--danger)] ring-1 ring-[var(--danger-line)]' },
  };

  return (
    <div className="flex min-h-dvh bg-[var(--bg-canvas)] text-[var(--ink-primary)] lg:h-dvh lg:overflow-hidden">
      <aside className="no-print hidden w-52 shrink-0 lg:block">
        <div className="sticky top-0 h-dvh">{sidebarContent}</div>
      </aside>

      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="fixed inset-0 z-50 flex bg-[var(--scrim)] lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
          >
            <motion.div
              initial={{ x: -260 }}
              animate={{ x: 0 }}
              exit={{ x: -260 }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              className="h-full w-64"
              onClick={(e) => e.stopPropagation()}
            >
              {sidebarContent}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-[var(--r-md)] border border-[var(--border-subtle)] p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)] lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            {user && (
              <div className="hidden min-w-0 items-center gap-1.5 text-[13px] sm:flex">
                <span className="truncate text-[var(--ink-muted)]">{user.tenantName}</span>
                <span className="text-[var(--border-strong)]">/</span>
                <span className="truncate font-medium text-[var(--ink-primary)]">
                  {t(lang, NAV_ITEMS.find((n) => n.id === route)?.labelKey ?? 'navDashboard')}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Currency */}
            <div
              role="radiogroup"
              aria-label="Currency"
              className="inline-flex h-8 items-center rounded-[var(--r-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-0.5 text-xs"
            >
              {(['GBP', 'TRY'] as const).map((cur) => (
                <button
                  key={cur}
                  type="button"
                  role="radio"
                  aria-checked={currency === cur}
                  onClick={() => setCurrency(cur)}
                  className={`h-full rounded-[3px] px-2 font-mono-num transition-colors duration-100 ${
                    currency === cur
                      ? 'bg-[var(--bg-surface-subtle)] font-semibold text-[var(--ink-primary)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {cur === 'GBP' ? '£ GBP' : '₺ TRY'}
                </button>
              ))}
            </div>

            <LanguageMenu />

            <NotificationBell />
          </div>
        </header>

        <main className="min-h-0 flex-1 px-4 pb-20 pt-4 sm:px-5 lg:overflow-y-auto lg:pb-14">
          <div className="mx-auto h-full w-full max-w-[100rem]">{children}</div>
        </main>
      </div>

      {twoFaModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4"
          onClick={() => setTwoFaModal(null)}
        >
          <form
            onSubmit={confirmTwoFa}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-3 rounded-[var(--r-lg)] border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-5 shadow-[var(--shadow-lg)]"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                {lang === 'tr' ? '2FA Authenticator Kurulumu (RFC 6238)' : '2FA Authenticator Setup (RFC 6238)'}
              </h2>
              <button
                type="button"
                onClick={() => setTwoFaModal(null)}
                className="rounded p-1 text-[var(--ink-muted)] hover:bg-[var(--bg-hover)]"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--ink-secondary)]">
              {lang === 'tr'
                ? 'Base32 anahtarını veya otpauth bağlantısını Authenticator uygulamanıza ekleyin ve üretilen 6 haneli kodu girin.'
                : 'Add this Base32 key or otpauth URI to your authenticator app, then enter the 6-digit code to confirm.'}
            </p>
            <code className="block break-all rounded-[var(--r-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 font-mono-num text-xs text-[var(--ink-primary)]">
              {twoFaModal.secret}
            </code>
            <a href={twoFaModal.otpauthUrl} className="block truncate text-[11px] text-[var(--brand)] hover:underline">
              {twoFaModal.otpauthUrl}
            </a>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={twoFaCode}
              onChange={(e) => setTwoFaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder={lang === 'tr' ? '6 haneli kod' : '6-digit code'}
              className="w-full rounded-[var(--r-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 font-mono-num text-sm tracking-[0.25em] text-[var(--ink-primary)]"
              required
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setTwoFaModal(null)}
                className="rounded-[var(--r-md)] border border-[var(--border-strong)] px-3 py-1.5 text-xs text-[var(--ink-secondary)] hover:bg-[var(--bg-hover)]"
              >
                {lang === 'tr' ? 'Kapat' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={twoFaBusy || twoFaCode.length !== 6}
                className="rounded-[var(--r-md)] bg-[var(--brand)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                {lang === 'tr' ? 'Doğrula' : 'Confirm'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Sonner-style Toasts (bottom-left, never overlaps top bar or Demo Director) */}
      <div className="no-print pointer-events-none fixed bottom-5 left-5 z-50 flex w-[22rem] max-w-[calc(100vw-2.5rem)] flex-col gap-2 lg:left-[16.5rem]">
        <AnimatePresence mode="popLayout">
          {toasts.map((toast) => {
            const meta = toastMeta[toast.tone] ?? toastMeta.info;
            const Icon = meta.icon;
            return (
              <motion.div
                key={toast.id}
                layout
                initial={{ opacity: 0, y: 12, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.97, transition: { duration: 0.14 } }}
                transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
                className="group pointer-events-auto flex items-start gap-3 rounded-xl border border-[var(--border-strong)] bg-[#1c1c1a]/95 px-3.5 py-3 shadow-[var(--shadow-lg)] backdrop-blur-md"
              >
                <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${meta.badge}`}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 flex-1 text-xs leading-snug">
                  <div className="font-semibold text-[var(--ink-primary)]">{toast.title}</div>
                  {toast.detail && (
                    <div className="mt-0.5 text-[var(--ink-secondary)]">{toast.detail}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="-mr-1 -mt-0.5 rounded-md p-1 text-[var(--ink-muted)] opacity-70 transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--ink-primary)] group-hover:opacity-100"
                  aria-label="Dismiss notification"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </div>
  );
};
