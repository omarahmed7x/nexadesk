import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { apiGet, apiRequest, ApiError } from '@/lib/api';

export interface PortalMe {
  customer: { id: string; fullName: string; email: string | null; phone: string | null; companyName: string | null } | null;
  organization: { id: string; name: string; slug: string } | null;
  permissions: string[];
}

interface PortalSessionValue {
  status: 'loading' | 'authenticated' | 'anonymous';
  me: PortalMe | null;
  signIn: (input: { email: string; password: string }) => Promise<void>;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
  can: (permission: string) => boolean;
}

const PortalSessionContext = createContext<PortalSessionValue | null>(null);

/**
 * The customer's session. It talks to /portal/* only, and the browser keeps its own portal
 * cookie, so a member of a team can be signed in to the portal as a customer in the same browser.
 */
export function PortalSessionProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [status, setStatus] = useState<'loading' | 'authenticated' | 'anonymous'>('loading');
  const [me, setMe] = useState<PortalMe | null>(null);

  const reload = useCallback(async () => {
    try {
      const value = await apiGet<PortalMe>('/portal/me');
      setMe(value);
      setStatus('authenticated');
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        setMe(null);
        setStatus('anonymous');
        return;
      }
      throw error;
    }
  }, []);

  useEffect(() => {
    void reload().catch(() => setStatus('anonymous'));
  }, [reload]);

  const signIn = useCallback(async (input: { email: string; password: string }) => {
    await apiRequest('/portal/login', { method: 'POST', body: input });
    await reload();
  }, [reload]);

  const signOut = useCallback(async () => {
    await apiRequest('/portal/logout', { method: 'POST' });
    setMe(null);
    setStatus('anonymous');
  }, []);

  const can = useCallback(
    (permission: string) => (me?.permissions ?? []).includes(permission),
    [me]
  );

  const value = useMemo<PortalSessionValue>(
    () => ({ status, me, signIn, signOut, reload, can }),
    [status, me, signIn, signOut, reload, can]
  );

  return <PortalSessionContext.Provider value={value}>{children}</PortalSessionContext.Provider>;
}

export function usePortalSession(): PortalSessionValue {
  const value = useContext(PortalSessionContext);
  if (!value) throw new Error('usePortalSession used outside PortalSessionProvider');
  return value;
}

export function RequirePortalAuth({ children }: { children: React.ReactNode }): React.ReactElement {
  const { status } = usePortalSession();
  const location = useLocation();
  if (status === 'loading') {
    return <div className="grid min-h-dvh place-items-center text-sm text-ink-muted">…</div>;
  }
  if (status === 'anonymous') {
    return <Navigate to="/portal/login" replace state={{ from: location.pathname }} />;
  }
  return <>{children}</>;
}
