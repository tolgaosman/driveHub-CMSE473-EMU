'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { User } from '@shared/contracts';
import { apiFetch } from '@/lib/api';
import { DEMO_MODE } from '@/lib/demo';
import { onSessionChange, readSession, Session, writeSession } from '@/lib/session';
import { Currency, Lang } from '@/lib/i18n';

export type RouteId =
  | 'landing'
  | 'inventory'
  | 'live-room'
  | 'schedule'
  | 'inspector'
  | 'reports'
  | 'team'
  | 'admin';

const ROUTE_TO_PATH: Record<RouteId, string> = {
  landing: '/',
  inventory: '/inventory',
  'live-room': '/live-room',
  schedule: '/schedule',
  inspector: '/inspector',
  reports: '/reports',
  team: '/team',
  admin: '/admin',
};

function pathToRoute(pathname: string): RouteId {
  if (pathname.startsWith('/inventory')) return 'inventory';
  if (pathname.startsWith('/live-room')) return 'live-room';
  if (pathname.startsWith('/schedule')) return 'schedule';
  if (pathname.startsWith('/inspector')) return 'inspector';
  if (pathname.startsWith('/reports')) return 'reports';
  if (pathname.startsWith('/team')) return 'team';
  if (pathname.startsWith('/admin')) return 'admin';
  return 'landing';
}

export interface DemoAccountSummary {
  id: string;
  email: string;
  fullName: string;
  role: User['role'];
  tenantId: string;
  tenantName: string;
  avatarInitials: string;
}

interface ToastMessage {
  id: string;
  title: string;
  detail?: string;
  tone: 'info' | 'success' | 'warning' | 'danger';
}

export interface TwoFactorChallenge {
  requiresTwoFactor: true;
  setupRequired: boolean;
  challengeToken: string;
  secret?: string;
  otpauthUrl?: string;
}

interface AppContextValue {
  user: User | null;
  token: string | null;
  hydrated: boolean;
  accounts: DemoAccountSummary[];
  route: RouteId;
  activeAuctionId: string;
  scheduleVehicleId: string | null;
  lang: Lang;
  currency: Currency;
  exchangeRate: number;
  toasts: ToastMessage[];
  setRoute: (r: RouteId) => void;
  setActiveAuctionId: (id: string) => void;
  setScheduleVehicleId: (id: string | null) => void;
  setLang: (l: Lang) => void;
  setCurrency: (c: Currency) => void;
  switchPersona: (userId: string, targetRoute?: RouteId) => Promise<void>;
  loginWithCredentials: (email: string, password: string) => Promise<TwoFactorChallenge | null>;
  completeTwoFactorLogin: (challengeToken: string, code: string) => Promise<void>;
  logout: () => void;
  pushToast: (title: string, detail?: string, tone?: ToastMessage['tone']) => void;
  dismissToast: (id: string) => void;
  dataVersion: number;
  bumpDataVersion: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const router = useRouter();
  const pathname = usePathname() ?? '/';

  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState<boolean>(false);
  const [accounts, setAccounts] = useState<DemoAccountSummary[]>([]);
  const [activeAuctionId, setActiveAuctionId] = useState<string>('auc-bmw-320d');
  const [scheduleVehicleId, setScheduleVehicleId] = useState<string | null>('veh-qashqai');
  const [lang, setLang] = useState<Lang>('en');
  const [currency, setCurrency] = useState<Currency>('GBP');
  const [exchangeRate, setExchangeRate] = useState<number>(44.2);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [dataVersion, setDataVersion] = useState<number>(0);

  const route = pathToRoute(pathname);

  const setRoute = useCallback(
    (r: RouteId) => {
      router.push(ROUTE_TO_PATH[r]);
    },
    [router]
  );

  const pushToast = useCallback(
    (title: string, detail?: string, tone: ToastMessage['tone'] = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [{ id, title, detail, tone }, ...prev].slice(0, 4));
      setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4200);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const bumpDataVersion = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  // Hydrate the persisted session on client mount and follow renewals / forced sign-out
  useEffect(() => {
    const saved = readSession();
    if (saved) {
      setToken(saved.token);
      setUser(saved.user);
    }
    setHydrated(true);
    return onSessionChange((session) => {
      setToken(session?.token ?? null);
      setUser(session?.user ?? null);
    });
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    if (!DEMO_MODE) return;
    apiFetch<{ accounts: DemoAccountSummary[] }>('/api/demo/accounts')
      .then((res) => setAccounts(res.accounts))
      .catch(() => {
        // Backend starting up
      });
  }, [dataVersion]);

  // REQ-5.5: the administrator's daily GBP/TRY rate
  useEffect(() => {
    apiFetch<{ gbpToTry: number }>('/api/exchange-rate')
      .then((res) => setExchangeRate(res.gbpToTry))
      .catch(() => { });
  }, [dataVersion]);

  const switchPersona = useCallback(
    async (userId: string, targetRoute?: RouteId) => {
      const res = await apiFetch<Session>('/api/auth/demo-switch', {
        method: 'POST',
        body: { userId },
      });
      writeSession({ token: res.token, refreshToken: res.refreshToken, user: res.user });
      if (targetRoute) {
        setRoute(targetRoute);
      } else {
        if (res.user.role === 'DEALER') setRoute('live-room');
        else if (res.user.role === 'INSPECTOR') setRoute('inspector');
        else if (res.user.role === 'PLATFORM_ADMIN') setRoute('admin');
        else setRoute('inventory');
      }
      bumpDataVersion();
      pushToast(
        `${res.user.fullName} · ${res.user.role.replace('_', ' ')}`,
        `Laravel JWT issued for ${res.user.tenantName}`,
        'success'
      );
    },
    [bumpDataVersion, pushToast, setRoute]
  );

  const loginWithCredentials = useCallback(
    async (email: string, password: string): Promise<TwoFactorChallenge | null> => {
      const res = await apiFetch<Session | TwoFactorChallenge>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      if ('requiresTwoFactor' in res && res.requiresTwoFactor) {
        return res;
      }
      const session = res as Session;
      writeSession({ token: session.token, refreshToken: session.refreshToken, user: session.user });
      if (session.user.role === 'DEALER') setRoute('live-room');
      else if (session.user.role === 'INSPECTOR') setRoute('inspector');
      else if (session.user.role === 'PLATFORM_ADMIN') setRoute('admin');
      else setRoute('inventory');
      bumpDataVersion();
      pushToast(`Welcome back, ${session.user.fullName}`, session.user.tenantName, 'success');
      return null;
    },
    [bumpDataVersion, pushToast, setRoute]
  );

  const completeTwoFactorLogin = useCallback(
    async (challengeToken: string, code: string) => {
      const res = await apiFetch<Session>('/api/auth/login/2fa', {
        method: 'POST',
        body: { challengeToken, code },
      });
      writeSession({ token: res.token, refreshToken: res.refreshToken, user: res.user });
      if (res.user.role === 'DEALER') setRoute('live-room');
      else if (res.user.role === 'INSPECTOR') setRoute('inspector');
      else if (res.user.role === 'PLATFORM_ADMIN') setRoute('admin');
      else setRoute('inventory');
      bumpDataVersion();
      pushToast(`Welcome back, ${res.user.fullName}`, res.user.tenantName, 'success');
    },
    [bumpDataVersion, pushToast, setRoute]
  );

  const logout = useCallback(() => {
    const refreshToken = readSession()?.refreshToken;
    if (refreshToken) {
      // REQ-1.7: revoke server-side; the local session is cleared either way
      apiFetch('/api/auth/logout', { method: 'POST', body: { refreshToken } }).catch(() => { });
    }
    writeSession(null);
    setRoute('landing');
    pushToast('Signed out', 'Session revoked', 'info');
  }, [pushToast, setRoute]);

  return (
    <AppContext.Provider
      value={{
        user,
        token,
        hydrated,
        accounts,
        route,
        activeAuctionId,
        scheduleVehicleId,
        lang,
        currency,
        exchangeRate,
        toasts,
        setRoute,
        setActiveAuctionId,
        setScheduleVehicleId,
        setLang,
        setCurrency,
        switchPersona,
        loginWithCredentials,
        completeTwoFactorLogin,
        logout,
        pushToast,
        dismissToast,
        dataVersion,
        bumpDataVersion,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
