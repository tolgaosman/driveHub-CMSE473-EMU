import type { User } from '@shared/contracts';

export interface Session {
  token: string;
  refreshToken: string;
  user: User;
}

const TOKEN_KEY = 'drivehub_token';
const REFRESH_KEY = 'drivehub_refresh';
const USER_KEY = 'drivehub_user';

type Listener = (session: Session | null) => void;
const listeners = new Set<Listener>();

export function readSession(): Session | null {
  if (typeof window === 'undefined') return null;
  try {
    const token = window.localStorage.getItem(TOKEN_KEY);
    const refreshToken = window.localStorage.getItem(REFRESH_KEY);
    const user = window.localStorage.getItem(USER_KEY);
    if (!token || !refreshToken || !user) return null;
    return { token, refreshToken, user: JSON.parse(user) as User };
  } catch {
    return null;
  }
}

export function writeSession(session: Session | null): void {
  try {
    if (session) {
      window.localStorage.setItem(TOKEN_KEY, session.token);
      window.localStorage.setItem(REFRESH_KEY, session.refreshToken);
      window.localStorage.setItem(USER_KEY, JSON.stringify(session.user));
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
      window.localStorage.removeItem(REFRESH_KEY);
      window.localStorage.removeItem(USER_KEY);
    }
  } catch {
    // storage unavailable (private mode)
  }
  listeners.forEach((listener) => listener(session));
}

export function onSessionChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let inFlight: Promise<string | null> | null = null;

async function rotate(staleToken: string): Promise<string | null> {
  const current = readSession();
  if (!current) return null;
  // Another tab (or an earlier request) already renewed the session
  if (current.token !== staleToken) return current.token;

  const res = await fetch('/api/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ refreshToken: current.refreshToken }),
  });
  if (res.status === 401) {
    writeSession(null);
    return null;
  }
  if (!res.ok) return null;
  const data = (await res.json()) as Session;
  writeSession({ token: data.token, refreshToken: data.refreshToken, user: data.user });
  return data.token;
}

/**
 * REQ-1.1: exchange the refresh token for a new access token. Refresh tokens are single-use,
 * so concurrent callers (including other tabs) must be serialised.
 */
export function refreshAccessToken(staleToken: string): Promise<string | null> {
  if (!inFlight) {
    const run = () => rotate(staleToken);
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    inFlight = Promise.resolve(locks ? locks.request('drivehub-refresh', run) : run())
      .catch(() => null)
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}
