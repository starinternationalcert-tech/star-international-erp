import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import { apiRequest, setAuthToken } from '../lib/api.ts';
import type { AuthUser, UserRole } from '../types/erp.ts';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  needsSetup: boolean;
  hasBootstrapEnv: boolean;
  companyName: string;
  currency: string;
  setCurrency: (currency: string) => void;
  setCompanyName: (name: string) => void;
  login: (email: string, password: string) => Promise<void>;
  setupAdmin: (payload: {
    full_name: string;
    email: string;
    password: string;
    bootstrap_passcode?: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  hasRole: (...roles: UserRole[]) => boolean;
  refreshStatus: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [hasBootstrapEnv, setHasBootstrapEnv] = useState(false);
  const [companyName, setCompanyName] = useState('Star International Certification Services');
  const [currency, setCurrency] = useState('INR');

  const refreshStatus = useCallback(async () => {
    try {
      const status = await apiRequest<{
        needsSetup: boolean;
        hasBootstrapEnv: boolean;
        settings?: { company_name?: string; currency?: string };
      }>('/api/auth/status');
      setNeedsSetup(status.needsSetup);
      setHasBootstrapEnv(status.hasBootstrapEnv);
      if (status.settings?.company_name) setCompanyName(status.settings.company_name);
      if (status.settings?.currency) setCurrency(status.settings.currency);
    } catch (err) {
      console.error('Failed to check auth status:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    setUser(res.user);
    setNeedsSetup(false);
  }, []);

  const setupAdmin = useCallback(
    async (payload: { full_name: string; email: string; password: string; bootstrap_passcode?: string }) => {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      setUser(res.user);
      setNeedsSetup(false);
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless of network response
    }
    setAuthToken(null);
    setUser(null);
  }, []);

  const hasRole = useCallback(
    (...roles: UserRole[]) => {
      if (!user) return false;
      return roles.includes(user.role);
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        needsSetup,
        hasBootstrapEnv,
        companyName,
        currency,
        setCurrency,
        setCompanyName,
        login,
        setupAdmin,
        logout,
        hasRole,
        refreshStatus,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
