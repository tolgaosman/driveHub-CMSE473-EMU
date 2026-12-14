'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Loader2, ShieldCheck } from 'lucide-react';
import { TwoFactorChallenge, useApp } from '@/context/AppContext';
import { Wordmark } from '@/components/layout/AppShell';
import { LanguageMenu } from '@/components/ui/LanguageMenu';
import { Field, buttonClass, inputClass } from '@/components/ui/primitives';
import { DEMO_MODE } from '@/lib/demo';

const DEMO_ROLES = [
  {
    id: 'user-ayse',
    name: 'Ayşe Kaya',
    role: { en: 'Gallery manager', tr: 'Galeri yöneticisi' },
    tenant: 'Lefkoşa Auto Gallery',
  },
  {
    id: 'user-mehmet',
    name: 'Mehmet Demir',
    role: { en: 'Wholesale dealer', tr: 'Toptan alıcı' },
    tenant: 'Girne Motors',
  },
  {
    id: 'user-kemal',
    name: 'Kemal Arslan',
    role: { en: 'Field inspector', tr: 'Saha eksperi' },
    tenant: 'Lefkoşa Auto Gallery',
  },
  {
    id: 'user-admin',
    name: 'Tolga O. Falay',
    role: { en: 'Platform admin', tr: 'Platform yöneticisi' },
    tenant: 'DriveHub Platform Ops',
  },
];

export const LoginPage: React.FC = () => {
  const { switchPersona, loginWithCredentials, completeTwoFactorLogin, pushToast, lang } = useApp();
  const [email, setEmail] = useState(DEMO_MODE ? 'ayse.kaya@gallery-lefkosa.com' : '');
  const [password, setPassword] = useState(DEMO_MODE ? 'password123' : '');
  const [twoFactor, setTwoFactor] = useState<TwoFactorChallenge | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [loadingRole, setLoadingRole] = useState<string | null>(null);
  const tr = lang === 'tr';

  const handleRoleLaunch = async (userId: string) => {
    setLoadingRole(userId);
    try {
      await switchPersona(userId);
    } catch (err) {
      pushToast(tr ? 'Giriş yapılamadı' : 'Sign in failed', (err as Error).message, 'danger');
      setLoginError((err as Error).message);
    } finally {
      setLoadingRole(null);
    }
  };

  const handleManualLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    setSigningIn(true);
    try {
      if (twoFactor) {
        await completeTwoFactorLogin(twoFactor.challengeToken, totpCode.trim());
      } else {
        const challenge = await loginWithCredentials(email, password);
        if (challenge) {
          setTwoFactor(challenge);
          setTotpCode('');
        }
      }
    } catch (err) {
      setLoginError((err as Error).message);
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5">
        <Wordmark sub="KKTC" />
        <LanguageMenu />
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-8">
        <div className={`w-full ${DEMO_MODE ? 'max-w-[44rem]' : 'max-w-[22rem]'}`}>
          <h1 className="text-lg font-semibold">{tr ? 'Giriş yap' : 'Sign in'}</h1>
          <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
            {tr
              ? 'Kuzey Kıbrıs oto galerileri için araç ekspertiz ve ihale sistemi.'
              : 'Vehicle inspection and dealer auctions for North Cyprus galleries.'}
          </p>

          <div
            className={`mt-4 grid overflow-hidden rounded-[var(--r-lg)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] ${DEMO_MODE ? 'md:grid-cols-2' : ''}`}
          >
            <form onSubmit={handleManualLogin} className="space-y-3 p-5">
              {!twoFactor ? (
                <>
                  <Field label={tr ? 'İş e-postası' : 'Work email'} htmlFor="login-email">
                    <input
                      id="login-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className={inputClass}
                      required
                    />
                  </Field>
                  <Field label={tr ? 'Parola' : 'Password'} htmlFor="login-password">
                    <input
                      id="login-password"
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className={inputClass}
                      required
                    />
                  </Field>
                </>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-[var(--ink-primary)]">
                    <ShieldCheck className="h-4 w-4 text-[var(--brand)]" />
                    <span>{tr ? 'İki adımlı doğrulama (RFC 6238)' : 'Two-factor verification (RFC 6238)'}</span>
                  </div>
                  {twoFactor.setupRequired && twoFactor.secret && (
                    <div className="space-y-2 rounded-[var(--r-md)] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-[11px]">
                      <p className="text-[var(--ink-secondary)]">
                        {tr
                          ? 'İlk girişte aşağıdaki Base32 anahtarını veya otpauth bağlantısını Authenticator uygulamanıza ekleyin:'
                          : 'First-time setup: add this Base32 key or otpauth URI to your authenticator app:'}
                      </p>
                      <code className="block break-all rounded bg-[var(--bg-surface)] px-2 py-1 font-mono-num text-[var(--ink-primary)]">
                        {twoFactor.secret}
                      </code>
                      {twoFactor.otpauthUrl && (
                        <a
                          href={twoFactor.otpauthUrl}
                          className="block truncate text-[var(--brand)] hover:underline"
                        >
                          {twoFactor.otpauthUrl}
                        </a>
                      )}
                    </div>
                  )}
                  <Field label={tr ? '6 haneli doğrulama kodu' : '6-digit verification code'} htmlFor="login-totp">
                    <input
                      id="login-totp"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className={`${inputClass} font-mono-num tracking-[0.25em]`}
                      required
                    />
                  </Field>
                  <button
                    type="button"
                    onClick={() => {
                      setTwoFactor(null);
                      setTotpCode('');
                      setLoginError(null);
                    }}
                    className="text-xs text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                  >
                    {tr ? '← E-posta ve parolaya dön' : '← Back to email and password'}
                  </button>
                </div>
              )}

              {loginError && (
                <p role="alert" className="text-xs text-[var(--danger)]">
                  {loginError}
                </p>
              )}

              <button type="submit" disabled={signingIn} className={buttonClass('primary', 'md', 'w-full')}>
                {signingIn && <Loader2 className="h-4 w-4 animate-spin" />}
                {twoFactor ? (tr ? 'Doğrula ve giriş yap' : 'Verify and sign in') : tr ? 'Giriş yap' : 'Sign in'}
              </button>
              <Link href="/forgot-password" className="block text-xs text-[var(--brand)] hover:underline">
                {tr ? 'Parolamı unuttum' : 'Forgot password?'}
              </Link>
              <p className="text-[11px] text-[var(--ink-muted)]">
                {tr ? '5 hatalı denemeden sonra hesap kilitlenir.' : 'Accounts lock after 5 failed attempts.'}
              </p>
            </form>

            {DEMO_MODE && (
              <div className="border-t border-[var(--border-subtle)] p-3 md:border-l md:border-t-0">
                <div className="eyebrow px-2 pb-1 pt-1">{tr ? 'Demo hesapları' : 'Demo accounts'}</div>
                <ul>
                  {DEMO_ROLES.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        disabled={loadingRole !== null}
                        onClick={() => handleRoleLaunch(r.id)}
                        className="group flex w-full items-center gap-3 rounded-[var(--r-md)] px-2 py-2 text-left transition-colors duration-100 hover:bg-[var(--bg-hover)] disabled:opacity-60"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium">{r.name}</span>
                          <span className="block truncate text-[11px] text-[var(--ink-muted)]">
                            {r.role[lang]} · {r.tenant}
                          </span>
                        </span>
                        {loadingRole === r.id ? (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--ink-muted)]" />
                        ) : (
                          <ArrowRight className="h-4 w-4 shrink-0 text-[var(--ink-muted)] transition-[color,transform] duration-150 group-hover:translate-x-0.5 group-hover:text-[var(--brand)]" />
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </main>

      <footer className="shrink-0 px-5 pb-16 text-center text-[11px] text-[var(--ink-muted)] sm:pb-4">
        EMU CMSE473 · Group 17 · Tolga Osman Falay · Davut İnanlar · Safa Burak Şenbahar · Eren Manavoğlu
      </footer>
    </div>
  );
};
