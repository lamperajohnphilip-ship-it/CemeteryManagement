'use client';

import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useCallback,
  useMemo,
} from 'react';
import { usePathname } from 'next/navigation';
import {
  DEFAULT_THEME_PREFERENCE,
  PortalScope,
  ThemeAccentId,
  ThemeMode,
  ThemePreference,
  applyThemeToDocument,
  getPortalFromPath,
  isAdminAuthPath,
  readStoredTheme,
  writeStoredTheme,
} from '../lib/theme-config';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

interface ThemeContextValue {
  portal: PortalScope;
  mode: ThemeMode;
  accent: ThemeAccentId;
  mounted: boolean;
  setMode: (mode: ThemeMode, scope?: PortalScope) => void;
  toggleMode: (scope?: PortalScope) => void;
  setAccent: (accent: ThemeAccentId, scope?: PortalScope) => void;
  setPreference: (pref: ThemePreference, scope?: PortalScope) => void;
  resetToDefault: (scope?: PortalScope) => void;
  setAdminAccountKey: (accountKey: string | null) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  portal: 'user',
  mode: DEFAULT_THEME_PREFERENCE.mode,
  accent: DEFAULT_THEME_PREFERENCE.accent,
  mounted: false,
  setMode: () => {},
  toggleMode: () => {},
  setAccent: () => {},
  setPreference: () => {},
  resetToDefault: () => {},
  setAdminAccountKey: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const portal = getPortalFromPath(pathname);
  const isAuthPage = isAdminAuthPath(pathname);

  const [adminAccountKey, setAdminAccountKeyState] = useState<string | null>(null);
  const [preference, setPreferenceState] = useState<ThemePreference>(DEFAULT_THEME_PREFERENCE);
  const [mounted, setMounted] = useState(false);

  const resolveAccountKey = useCallback(
    (targetPortal: PortalScope): string | null => {
      if (targetPortal !== 'admin') return null;
      if (adminAccountKey) return adminAccountKey;
      if (typeof window !== 'undefined') {
        try {
          return window.localStorage.getItem('eternalrest_active_admin_key');
        } catch {
          return null;
        }
      }
      return null;
    },
    [adminAccountKey]
  );

  // Synchronously load & apply ONLY the active portal's theme before paint on portal/auth boundary changes
  useIsomorphicLayoutEffect(() => {
    if (isAuthPage) {
      setPreferenceState((prev) =>
        prev.mode === DEFAULT_THEME_PREFERENCE.mode && prev.accent === DEFAULT_THEME_PREFERENCE.accent
          ? prev
          : DEFAULT_THEME_PREFERENCE
      );
      applyThemeToDocument(DEFAULT_THEME_PREFERENCE, 'admin', true);
      setMounted(true);
      return;
    }
    const accountKey = resolveAccountKey(portal);
    const stored = readStoredTheme(portal, accountKey);
    setPreferenceState((prev) =>
      prev.mode === stored.mode && prev.accent === stored.accent ? prev : stored
    );
    applyThemeToDocument(stored, portal, false);
    setMounted(true);
  }, [portal, isAuthPage, resolveAccountKey]);

  // Sync across browser tabs ONLY for the SAME portal (Admin tab NEVER affects User tab, User tab NEVER affects Admin tab)
  useEffect(() => {
    if (isAuthPage) return;
    const onStorage = (e: StorageEvent) => {
      if (!e.key) return;
      const isMatchingKey =
        (portal === 'user' && e.key === 'eternalrest_theme_user') ||
        (portal === 'admin' && e.key.startsWith('eternalrest_theme_admin'));

      if (!isMatchingKey) return;

      const stored = readStoredTheme(portal, resolveAccountKey(portal));
      setPreferenceState(stored);
      applyThemeToDocument(stored, portal, false);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [portal, isAuthPage, resolveAccountKey]);

  const setPreference = useCallback(
    (next: ThemePreference, scope?: PortalScope) => {
      const targetPortal = scope ?? portal;
      const cleanNext: ThemePreference = { mode: next.mode === 'dark' ? 'dark' : 'light', accent: 'emerald' };
      const accountKey = resolveAccountKey(targetPortal);
      writeStoredTheme(targetPortal, cleanNext, accountKey);
      // Only update live document DOM if we are currently in that exact portal
      if (targetPortal === portal && !isAuthPage) {
        setPreferenceState(cleanNext);
        applyThemeToDocument(cleanNext, targetPortal, false);
      }
    },
    [portal, isAuthPage, resolveAccountKey]
  );

  const setMode = useCallback(
    (mode: ThemeMode, scope?: PortalScope) => {
      const targetPortal = scope ?? portal;
      const cleanNext: ThemePreference = { mode: mode === 'dark' ? 'dark' : 'light', accent: 'emerald' };
      const accountKey = resolveAccountKey(targetPortal);
      writeStoredTheme(targetPortal, cleanNext, accountKey);
      if (targetPortal === portal && !isAuthPage) {
        setPreferenceState(cleanNext);
        applyThemeToDocument(cleanNext, targetPortal, false);
      }
    },
    [portal, isAuthPage, resolveAccountKey]
  );

  const toggleMode = useCallback(
    (scope?: PortalScope) => {
      const targetPortal = scope ?? portal;
      const accountKey = resolveAccountKey(targetPortal);
      const current = readStoredTheme(targetPortal, accountKey);
      const cleanNext: ThemePreference = {
        mode: current.mode === 'dark' ? 'light' : 'dark',
        accent: 'emerald',
      };
      writeStoredTheme(targetPortal, cleanNext, accountKey);
      if (targetPortal === portal && !isAuthPage) {
        setPreferenceState(cleanNext);
        applyThemeToDocument(cleanNext, targetPortal, false);
      }
    },
    [portal, isAuthPage, resolveAccountKey]
  );

  const setAccent = useCallback(
    (_accent: ThemeAccentId, scope?: PortalScope) => {
      const targetPortal = scope ?? portal;
      const accountKey = resolveAccountKey(targetPortal);
      const current = readStoredTheme(targetPortal, accountKey);
      const cleanNext: ThemePreference = { mode: current.mode, accent: 'emerald' };
      writeStoredTheme(targetPortal, cleanNext, accountKey);
      if (targetPortal === portal && !isAuthPage) {
        setPreferenceState(cleanNext);
        applyThemeToDocument(cleanNext, targetPortal, false);
      }
    },
    [portal, isAuthPage, resolveAccountKey]
  );

  const resetToDefault = useCallback(
    (scope?: PortalScope) => {
      const targetPortal = scope ?? portal;
      const cleanNext: ThemePreference = { ...DEFAULT_THEME_PREFERENCE };
      const accountKey = resolveAccountKey(targetPortal);
      writeStoredTheme(targetPortal, cleanNext, accountKey);
      if (targetPortal === portal && !isAuthPage) {
        setPreferenceState(cleanNext);
        applyThemeToDocument(cleanNext, targetPortal, false);
      }
    },
    [portal, isAuthPage, resolveAccountKey]
  );

  const setAdminAccountKey = useCallback((key: string | null) => {
    setAdminAccountKeyState(key);
    if (key && typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('eternalrest_active_admin_key', key);
      } catch {}
    }
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      portal,
      mode: preference.mode,
      accent: preference.accent,
      mounted,
      setMode,
      toggleMode,
      setAccent,
      setPreference,
      resetToDefault,
      setAdminAccountKey,
    }),
    [
      portal,
      preference.mode,
      preference.accent,
      mounted,
      setMode,
      toggleMode,
      setAccent,
      setPreference,
      resetToDefault,
      setAdminAccountKey,
    ]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
