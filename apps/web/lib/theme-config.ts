export type ThemeMode = 'light' | 'dark';

export type ThemeAccentId = 'emerald';

export type PortalScope = 'user' | 'admin';

export interface ThemePreference {
  mode: ThemeMode;
  accent: ThemeAccentId;
}

export interface ThemeAccentPreset {
  id: ThemeAccentId;
  name: string;
  description: string;
  swatch: string;
  secondarySwatch: string;
  darkSwatch: string;
}

export const DEFAULT_THEME_PREFERENCE: ThemePreference = {
  mode: 'light',
  accent: 'emerald',
};

export const THEME_ACCENT_PRESETS: ThemeAccentPreset[] = [
  {
    id: 'emerald',
    name: 'Emerald Garden',
    description: 'Default cemetery color theme',
    swatch: '#14532D',
    secondarySwatch: '#347B58',
    darkSwatch: '#1F7A48',
  },
];

export const VALID_MODES: ThemeMode[] = ['light', 'dark'];
export const VALID_ACCENTS: ThemeAccentId[] = ['emerald'];

export function isAdminPortalPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

export function isAdminAuthPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === '/admin-log' || pathname.startsWith('/admin-log/');
}

export function getPortalFromPath(pathname: string | null | undefined): PortalScope {
  return isAdminPortalPath(pathname) ? 'admin' : 'user';
}

export function getStorageKey(portal: PortalScope, accountKey?: string | null): string {
  if (portal === 'admin') {
    const cleanAccount = (accountKey || '').trim().toLowerCase().replace(/[^a-z0-9@._-]/g, '');
    if (cleanAccount) {
      return `eternalrest_theme_admin_${cleanAccount}`;
    }
    return 'eternalrest_theme_admin';
  }
  return 'eternalrest_theme_user';
}

export function normalizeThemePreference(raw: unknown): ThemePreference {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_THEME_PREFERENCE };
  const obj = raw as Record<string, unknown>;
  const mode: ThemeMode = obj.mode === 'dark' ? 'dark' : 'light';
  return { mode, accent: 'emerald' };
}

export function readStoredTheme(portal: PortalScope, accountKey?: string | null): ThemePreference {
  if (typeof window === 'undefined') return { ...DEFAULT_THEME_PREFERENCE };
  try {
    const primaryKey = getStorageKey(portal, accountKey);
    const saved = window.localStorage.getItem(primaryKey);
    if (saved) {
      return normalizeThemePreference(JSON.parse(saved));
    }
    if (portal === 'admin' && accountKey) {
      const generic = window.localStorage.getItem('eternalrest_theme_admin');
      if (generic) {
        return normalizeThemePreference(JSON.parse(generic));
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return { ...DEFAULT_THEME_PREFERENCE };
}

export function writeStoredTheme(
  portal: PortalScope,
  pref: ThemePreference,
  accountKey?: string | null
): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized: ThemePreference = { mode: pref.mode === 'dark' ? 'dark' : 'light', accent: 'emerald' };
    const payload = JSON.stringify(normalized);
    const primaryKey = getStorageKey(portal, accountKey);
    window.localStorage.setItem(primaryKey, payload);
    if (portal === 'admin') {
      window.localStorage.setItem('eternalrest_theme_admin', payload);
      if (accountKey) {
        window.localStorage.setItem('eternalrest_active_admin_key', accountKey);
      }
    }
  } catch {
    // Ignore storage write errors
  }
}

export function applyThemeToDocument(
  pref: ThemePreference,
  portal: PortalScope,
  forceLightForAuth = false
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const effectiveMode: ThemeMode = forceLightForAuth ? 'light' : pref.mode === 'dark' ? 'dark' : 'light';

  root.setAttribute('data-portal', forceLightForAuth ? 'admin-auth' : portal);
  root.setAttribute('data-theme', effectiveMode);
  root.setAttribute('data-accent', 'emerald');
  root.style.colorScheme = effectiveMode;

  if (portal === 'admin' && !forceLightForAuth) {
    root.setAttribute('data-admin-theme', effectiveMode);
    root.removeAttribute('data-user-theme');
  } else if (!forceLightForAuth) {
    root.setAttribute('data-user-theme', effectiveMode);
    root.removeAttribute('data-admin-theme');
  } else {
    root.removeAttribute('data-admin-theme');
    root.removeAttribute('data-user-theme');
  }
}

/**
 * Inline boot script injected into <head> before first paint to prevent theme flicker
 * and enforce strict Admin vs User/Public portal isolation.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var p=window.location.pathname||'';var isAdminAuth=(p==='/admin-log'||p.indexOf('/admin-log/')===0);var isAdmin=(p==='/admin'||p.indexOf('/admin/')===0);var r=document.documentElement;if(isAdminAuth){r.setAttribute('data-portal','admin-auth');r.setAttribute('data-theme','light');r.setAttribute('data-accent','emerald');r.style.colorScheme='light';return;}var portal=isAdmin?'admin':'user';var raw=null;if(isAdmin){var ak=localStorage.getItem('eternalrest_active_admin_key');if(ak){var clean=ak.trim().toLowerCase().replace(/[^a-z0-9@._-]/g,'');raw=localStorage.getItem('eternalrest_theme_admin_'+clean);}if(!raw){raw=localStorage.getItem('eternalrest_theme_admin');}}else{raw=localStorage.getItem('eternalrest_theme_user');}var mode='light';if(raw){var parsed=JSON.parse(raw);if(parsed&&parsed.mode==='dark')mode='dark';}r.setAttribute('data-portal',portal);r.setAttribute('data-theme',mode);r.setAttribute('data-accent','emerald');r.style.colorScheme=mode;if(isAdmin){r.setAttribute('data-admin-theme',mode);r.removeAttribute('data-user-theme');}else{r.setAttribute('data-user-theme',mode);r.removeAttribute('data-admin-theme');}}catch(e){var r=document.documentElement;r.setAttribute('data-portal','user');r.setAttribute('data-theme','light');r.setAttribute('data-accent','emerald');}})();`;
