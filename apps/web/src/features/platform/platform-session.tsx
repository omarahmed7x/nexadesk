import { createContext, useCallback, useContext, useMemo, useState } from 'react';

const STORAGE_KEY = 'nexadesk.platform.token';

export interface PlatformUser {
  id: string;
  email: string;
  fullName: string;
}

interface PlatformSessionValue {
  token: string | null;
  user: PlatformUser | null;
  permissions: string[];
  signIn: (result: { accessToken: string; user: PlatformUser; permissions: string[] }) => void;
  signOut: () => void;
  request: <T>(path: string, init?: RequestInit) => Promise<T>;
}

const PlatformSessionContext = createContext<PlatformSessionValue | null>(null);

/**
 * The platform session (docs/04 T-21). It is deliberately separate from the organization session:
 * a platform token has no organization, so it lives in its own storage key and its own header,
 * and the tenant app never reads it.
 */
export function PlatformSessionProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem(STORAGE_KEY));
  const [user, setUser] = useState<PlatformUser | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);

  const signIn = useCallback((result: { accessToken: string; user: PlatformUser; permissions: string[] }) => {
    sessionStorage.setItem(STORAGE_KEY, result.accessToken);
    setToken(result.accessToken);
    setUser(result.user);
    setPermissions(result.permissions);
  }, []);

  const signOut = useCallback(() => {
    sessionStorage.removeItem(STORAGE_KEY);
    setToken(null);
    setUser(null);
    setPermissions([]);
  }, []);

  const request = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const current = sessionStorage.getItem(STORAGE_KEY);
      const response = await fetch(`${import.meta.env.VITE_API_URL ?? '/api/v1'}${path}`, {
        ...init,
        headers: {
          ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
          ...(current ? { Authorization: `Bearer ${current}` } : {}),
          ...(init?.headers ?? {})
        }
      });
      if (response.status === 401 || response.status === 403) {
        // A platform token is short lived and has no refresh: the way back is to sign in again.
        sessionStorage.removeItem(STORAGE_KEY);
        setToken(null);
        throw new Error('PLATFORM_SESSION_ENDED');
      }
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        const message = (body as { error?: { message?: string } } | null)?.error?.message ?? 'Request failed';
        throw new Error(message);
      }
      return body as T;
    },
    []
  );

  const value = useMemo(
    () => ({ token, user, permissions, signIn, signOut, request }),
    [token, user, permissions, signIn, signOut, request]
  );

  return <PlatformSessionContext.Provider value={value}>{children}</PlatformSessionContext.Provider>;
}

export function usePlatformSession(): PlatformSessionValue {
  const value = useContext(PlatformSessionContext);
  if (!value) throw new Error('usePlatformSession outside PlatformSessionProvider');
  return value;
}
