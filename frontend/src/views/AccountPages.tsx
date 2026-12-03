'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { apiFetch } from '@/lib/api';
import { Wordmark } from '@/components/layout/AppShell';
import { LanguageMenu } from '@/components/ui/LanguageMenu';
import { Callout, Field, buttonClass, inputClass } from '@/components/ui/primitives';

const AuthCard: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => {
  const { lang } = useApp();
  return (
    <div className="flex min-h-dvh flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
        <Wordmark sub="KKTC" />
        <LanguageMenu />
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-8">
        <div className="w-full max-w-[22rem]">
          <h1 className="text-lg font-semibold">{title}</h1>
          <div className="mt-4 space-y-3 rounded-[var(--r-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            {children}
          </div>
          <Link href="/" className="mt-3 inline-block text-xs text-[var(--ink-muted)] hover:text-[var(--ink-primary)]">
            ← {lang === 'tr' ? 'Giriş ekranına dön' : 'Back to sign in'}
          </Link>
        </div>
      </main>
    </div>
  );
};

const queryToken = () => new URLSearchParams(window.location.search).get('token') ?? '';

const Submit: React.FC<{ busy: boolean; children: React.ReactNode }> = ({ busy, children }) => (
  <button type="submit" disabled={busy} className={buttonClass('primary', 'md', 'w-full')}>
    {busy && <Loader2 className="h-4 w-4 animate-spin" />}
    {children}
  </button>
);

const PasswordField: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => {
  const { lang } = useApp();
  return (
    <Field
      label={lang === 'tr' ? 'Yeni parola' : 'New password'}
      htmlFor="new-password"
      hint={lang === 'tr' ? 'En az 8 karakter, harf ve rakam içermeli.' : 'At least 8 characters with letters and numbers.'}
    >
      <input
        id="new-password"
        type="password"
        autoComplete="new-password"
        minLength={8}
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={inputClass}
      />
    </Field>
  );
};

/** REQ-1.5 */
export const ForgotPasswordPage: React.FC = () => {
  const { lang } = useApp();
  const tr = lang === 'tr';
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/auth/forgot-password', { method: 'POST', body: { email } });
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title={tr ? 'Parolamı unuttum' : 'Forgot password'}>
      {sent ? (
        <Callout tone="success">
          {tr
            ? 'Bu adrese kayıtlı bir hesap varsa 30 dakika geçerli bir bağlantı gönderildi.'
            : 'If an account exists for that address, a link valid for 30 minutes has been sent.'}
        </Callout>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Field label={tr ? 'İş e-postası' : 'Work email'} htmlFor="forgot-email">
            <input id="forgot-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
          </Field>
          {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
          <Submit busy={busy}>{tr ? 'Bağlantı gönder' : 'Send reset link'}</Submit>
        </form>
      )}
    </AuthCard>
  );
};

export const ResetPasswordPage: React.FC = () => {
  const { lang } = useApp();
  const tr = lang === 'tr';
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/auth/reset-password', { method: 'POST', body: { token: queryToken(), password } });
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title={tr ? 'Parolayı yenile' : 'Choose a new password'}>
      {done ? (
        <Callout tone="success">{tr ? 'Parolanız değiştirildi. Giriş yapabilirsiniz.' : 'Password changed. You can sign in now.'}</Callout>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <PasswordField value={password} onChange={setPassword} />
          {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
          <Submit busy={busy}>{tr ? 'Parolayı kaydet' : 'Save password'}</Submit>
        </form>
      )}
    </AuthCard>
  );
};

/** REQ-9.2 */
export const AcceptInvitePage: React.FC = () => {
  const { lang } = useApp();
  const tr = lang === 'tr';
  const [invite, setInvite] = useState<{ email: string; role: string; tenantName: string } | null>(null);
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ email: string; role: string; tenantName: string }>(`/api/auth/invitation?token=${encodeURIComponent(queryToken())}`)
      .then(setInvite)
      .catch((err) => setError((err as Error).message));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/auth/accept-invitation', { method: 'POST', body: { token: queryToken(), fullName, password } });
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard title={tr ? 'Daveti kabul et' : 'Accept invitation'}>
      {done ? (
        <Callout tone="success">{tr ? 'Hesabınız hazır. Giriş yapabilirsiniz.' : 'Your account is ready. You can sign in now.'}</Callout>
      ) : invite ? (
        <form onSubmit={submit} className="space-y-3">
          <p className="text-xs text-[var(--ink-secondary)]">
            {invite.tenantName} · {invite.role.replace('_', ' ')} · {invite.email}
          </p>
          <Field label={tr ? 'Ad soyad' : 'Full name'} htmlFor="invite-name">
            <input id="invite-name" required minLength={3} value={fullName} onChange={(e) => setFullName(e.target.value)} className={inputClass} />
          </Field>
          <PasswordField value={password} onChange={setPassword} />
          {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
          <Submit busy={busy}>{tr ? 'Hesabı oluştur' : 'Create account'}</Submit>
        </form>
      ) : (
        <p className="text-xs text-[var(--ink-secondary)]">{error ?? (tr ? 'Davet kontrol ediliyor…' : 'Checking invitation…')}</p>
      )}
    </AuthCard>
  );
};
