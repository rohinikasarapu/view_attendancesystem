import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as Keychain from 'react-native-keychain';
import { Admin, api } from '../api/endpoints';
import { ApiError, setUnauthorizedHandler } from '../api/client';

type AuthState = {
  loading: boolean;
  token: string | null;
  admin: Admin | null;
  signIn: (username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const SERVICE = 'smart-attendance-qr-admin';
const AuthContext = createContext<AuthState | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [admin, setAdmin] = useState<Admin | null>(null);

  const signOut = useCallback(async () => {
    setToken(null);
    setAdmin(null);
    try {
      await Keychain.resetGenericPassword({ service: SERVICE });
    } catch {
      // nothing stored
    }
  }, []);

  // Restore a saved session on launch and confirm the server still accepts it.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const saved = await Keychain.getGenericPassword({ service: SERVICE });
        if (saved) {
          const parsed = JSON.parse(saved.password) as { token: string; admin: Admin };
          await api.classrooms(parsed.token); // cheap authenticated call
          if (!cancelled) {
            setToken(parsed.token);
            setAdmin(parsed.admin);
          }
        }
      } catch (e) {
        // Offline at launch: keep the user signed out rather than trusting an unverified token.
        if (!(e instanceof ApiError) || e.status === 401) {
          await Keychain.resetGenericPassword({ service: SERVICE }).catch(() => undefined);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      signOut();
    });
    return () => setUnauthorizedHandler(null);
  }, [signOut]);

  const signIn = useCallback(async (username: string, password: string) => {
    const res = await api.login(username.trim(), password);
    await Keychain.setGenericPassword('admin', JSON.stringify({ token: res.token, admin: res.admin }), {
      service: SERVICE,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
    setToken(res.token);
    setAdmin(res.admin);
  }, []);

  const value = useMemo(() => ({ loading, token, admin, signIn, signOut }), [loading, token, admin, signIn, signOut]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
