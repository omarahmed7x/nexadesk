import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { apiGet, apiRequest, ApiError } from '@/lib/api';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  emailVerified: boolean;
  locale: string | null;
  organization: { id: string; name: string; slug: string };
  membership: { id: string; roleKey: string };
  permissions: string[];
}

export interface SignInInput {
  email: string;
  password: string;
  organizationSlug?: string;
}

type Status = 'loading' | 'authenticated' | 'anonymous';

interface SessionValue {
  status: Status;
  user: SessionUser | null;
  signIn: (input: SignInInput) => Promise<void>;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
  can: (permission: string) => boolean;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);

  const reload = useCallback(async () => {
    try {
      const me = await apiGet<SessionUser>('/auth/me');
      setUser(me);
      setStatus('authenticated');
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setUser(null);
        setStatus('anonymous');
        return;
      }
      throw error;
    }
  }, []);

  useEffect(() => {
    void reload().catch(() => setStatus('anonymous'));
  }, [reload]);

  const signIn = useCallback(
    async (input: SignInInput) => {
      await apiRequest('/auth/login', { method: 'POST', body: input });
      await reload();
    },
    [reload]
  );

  const signOut = useCallback(async () => {
    await apiRequest('/auth/logout', { method: 'POST' }).catch(() => undefined);
    setUser(null);
    setStatus('anonymous');
  }, []);

  const value = useMemo<SessionValue>(
    () => ({
      status,
      user,
      signIn,
      signOut,
      reload,
      can: (permission: string) => user?.permissions.includes(permission) ?? false
    }),
    [status, user, signIn, signOut, reload]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}

/** Screens behind the session. The server enforces every call; this only avoids a blank screen. */
export function RequireAuth({ children }: { children: React.ReactElement }): React.ReactElement {
  const { status } = useSession();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas">
        <span className="text-sm text-ink-muted">…</span>
      </div>
    );
  }
  if (status === 'anonymous') {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return children;
}
