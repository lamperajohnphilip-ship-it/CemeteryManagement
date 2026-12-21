'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import styles from './layout.module.css';
import { ThemeHeaderControls } from '../../../components/ThemeCustomizer';
import { useTheme } from '../../../components/ThemeProvider';
import AdminNotificationBell from '../../../components/AdminNotificationBell';
import { prefetchAdminModuleData } from '../../../lib/admin-prefetch';
import {
  AnnouncementsIcon,
  ArchiveIcon,
  BrandCrestIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DeceasedIcon,
  FeedbackIcon,
  GraveMapIcon,
  InquiriesIcon,
  MenuHamburgerIcon,
  OverviewIcon,
  PaymentsIcon,
  SettingsIcon,
  SignOutIcon,
  SmsIcon,
} from '../../../components/AdminIcons';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showLogout, setShowLogout] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const pathname = usePathname();
  const router = useRouter();
  const { mode: activeThemeMode, setMode: setThemeMode, setAdminAccountKey } = useTheme();

  const [adminProfile, setAdminProfile] = useState<{
    name?: string;
    email?: string;
    role?: string;
    avatar?: string | null;
    sessionTimeout?: number;
  } | null>(null);
  const [systemLogo, setSystemLogo] = useState<string | null>(null);
  const [systemName, setSystemName] = useState<string>('Jasaan Public Cemetery');
  const logoutContainerRef = useRef<HTMLDivElement | null>(null);

  const toggleSidebar = useCallback(() => setCollapsed((c) => !c), []);
  const toggleMobile = useCallback(() => setMobileOpen((m) => !m), []);

  const handleLogout = useCallback(
    async (reason: 'manual' | 'expired' | 'browser_session_ended' = 'manual') => {
      try {
        localStorage.removeItem('adminProfile');
        sessionStorage.removeItem('eternalrest_admin_tab_session');
      } catch {}
      try {
        const { logoutAdmin } = await import('../../actions/auth');
        await logoutAdmin(reason);
      } catch {}
      const target =
        reason === 'expired'
          ? '/admin-log?reason=expired'
          : reason === 'browser_session_ended'
            ? '/admin-log?reason=session_ended'
            : '/admin-log';
      router.replace(target);
    },
    [router]
  );

  // Load municipal logo from public settings (instant sessionStorage hydration + background refresh)
  useEffect(() => {
    try {
      const cachedBrand = sessionStorage.getItem('eternalrest_admin_brand_v1');
      if (cachedBrand) {
        const parsed = JSON.parse(cachedBrand) as { systemLogo?: string | null; systemName?: string };
        if ('systemLogo' in parsed) setSystemLogo(parsed.systemLogo ?? null);
        if (parsed.systemName) setSystemName(parsed.systemName);
      }
    } catch {}

    const loadBranding = () => {
      fetch('/api/settings/public', { cache: 'no-store' })
        .then((res) => res.json())
        .then((data) => {
          const nextLogo = data && 'systemLogo' in data ? data.systemLogo || null : undefined;
          const nextName =
            data && typeof data.systemName === 'string' && data.systemName.trim()
              ? data.systemName.trim()
              : undefined;
          if (nextLogo !== undefined) setSystemLogo(nextLogo);
          if (nextName !== undefined) setSystemName(nextName);
          try {
            sessionStorage.setItem(
              'eternalrest_admin_brand_v1',
              JSON.stringify({
                systemLogo: nextLogo !== undefined ? nextLogo : null,
                systemName: nextName || 'Jasaan Public Cemetery',
              })
            );
          } catch {}
        })
        .catch(() => { });
    };
    loadBranding();

    const onBrandUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ systemLogo?: string | null; systemName?: string }>).detail;
      if (detail && 'systemLogo' in detail) {
        setSystemLogo(detail.systemLogo ?? null);
      }
      if (detail && typeof detail.systemName === 'string' && detail.systemName.trim()) {
        setSystemName(detail.systemName.trim());
      }
      if (!detail || (!('systemLogo' in detail) && !('systemName' in detail))) {
        loadBranding();
      }
    };
    const onProfileUpdate = (e: Event) => {
      const detail = (
        e as CustomEvent<{ name?: string; email?: string; role?: string; avatar?: string | null }>
      ).detail;
      if (detail) {
        setAdminProfile((prev) => ({ ...prev, ...detail }));
        if (detail.email) {
          setAdminAccountKey(detail.email);
        }
      }
    };

    window.addEventListener('eternalrest:branding-updated', onBrandUpdate);
    window.addEventListener('eternalrest:profile-updated', onProfileUpdate);
    return () => {
      window.removeEventListener('eternalrest:branding-updated', onBrandUpdate);
      window.removeEventListener('eternalrest:profile-updated', onProfileUpdate);
    };
  }, []);

  // ── Server-Verified Auth Guard + No Auto-Login After Browser Reopen ─────
  useEffect(() => {
    let isMounted = true;

    // Clear any legacy persistent profile cache immediately
    try {
      localStorage.removeItem('adminProfile');
    } catch {}

    // Enforce browser-session boundary: if the browser/tab was closed and reopened
    // (even when browser session-restore preserves cookies), require manual sign-in.
    const hasActiveBrowserSession =
      typeof window !== 'undefined' &&
      sessionStorage.getItem('eternalrest_admin_tab_session') === '1';

    if (!hasActiveBrowserSession) {
      import('../../actions/auth')
        .then(({ logoutAdmin }) => logoutAdmin('browser_session_ended'))
        .catch(() => {})
        .finally(() => {
          if (isMounted) router.replace('/admin-log?reason=session_ended');
        });
      return () => {
        isMounted = false;
      };
    }

    import('../../actions/auth')
      .then(({ getAdminSessionProfile }) => getAdminSessionProfile())
      .then((prof) => {
        if (!isMounted) return;
        if (prof) {
          setAdminProfile({
            ...prof,
            avatar: prof.avatar ?? null,
            sessionTimeout: prof.sessionTimeout ?? 60,
          });
          const accountId = prof.email || prof.name || null;
          if (accountId) {
            setAdminAccountKey(accountId);
          }
          setAuthChecked(true);
        } else {
          try {
            sessionStorage.removeItem('eternalrest_admin_tab_session');
          } catch {}
          router.replace('/admin-log?reason=expired');
        }
      })
      .catch(() => {
        if (isMounted) {
          try {
            sessionStorage.removeItem('eternalrest_admin_tab_session');
          } catch {}
          router.replace('/admin-log');
        }
      });

    return () => {
      isMounted = false;
    };
  }, [router, setAdminAccountKey]);

  useEffect(() => {
    if (!authChecked) return;

    const timeoutMinutes =
      adminProfile?.sessionTimeout && adminProfile.sessionTimeout >= 5
        ? adminProfile.sessionTimeout
        : 60;
    let lastActivity = Date.now();
    const updateActivity = () => {
      lastActivity = Date.now();
    };

    const interval = setInterval(() => {
      const elapsed = Date.now() - lastActivity;
      if (elapsed > timeoutMinutes * 60 * 1000) {
        handleLogout('expired');
      }
    }, 30000);

    const events = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, updateActivity, { passive: true }));

    return () => {
      clearInterval(interval);
      events.forEach((ev) => window.removeEventListener(ev, updateActivity));
    };
  }, [authChecked, adminProfile?.sessionTimeout, handleLogout]);

  useEffect(() => {
    if (!showLogout) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (logoutContainerRef.current && !logoutContainerRef.current.contains(e.target as Node)) {
        setShowLogout(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowLogout(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showLogout]);

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth > 768) setMobileOpen(false);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const isSuperAdmin = !adminProfile?.role || adminProfile.role.toLowerCase() === 'super administrator';

  const menuItems = useMemo(
    () => [
      { name: 'DASHBOARD', path: '/admin/dashboard', icon: <OverviewIcon size={17} /> },
      { name: 'DECEASED INFORMATION', path: '/admin/deceased-information', icon: <DeceasedIcon size={17} /> },
      { name: 'INQUIRIES', path: '/admin/inquiries', icon: <InquiriesIcon size={17} /> },
      { name: 'GRAVE MAP', path: '/admin/grave-mapping', icon: <GraveMapIcon size={17} /> },
      { name: 'SMS NOTIFICATIONS', path: '/admin/sms', icon: <SmsIcon size={17} /> },
      { name: 'ANNOUNCEMENTS', path: '/admin/announcements', icon: <AnnouncementsIcon size={17} /> },
      { name: 'PAYMENT RECORDS', path: '/admin/payment-records', icon: <PaymentsIcon size={17} /> },
      { name: 'USER FEEDBACK', path: '/admin/reports', icon: <FeedbackIcon size={17} /> },
      { name: 'ARCHIVE', path: '/admin/archive', icon: <ArchiveIcon size={17} /> },
      ...(isSuperAdmin ? [{ name: 'SETTINGS', path: '/admin/settings', icon: <SettingsIcon size={17} /> }] : []),
    ],
    [isSuperAdmin]
  );

  // Clear optimistic navigation highlight as soon as the route finishes switching
  useEffect(() => {
    setPendingPath(null);
  }, [pathname]);

  // Safety clear in case a navigation is cancelled or identical
  useEffect(() => {
    if (!pendingPath) return;
    const timer = setTimeout(() => setPendingPath(null), 8000);
    return () => clearTimeout(timer);
  }, [pendingPath]);

  // Pre-warm all admin sidebar route bundles during idle time right after auth completes (production only — avoids compiling all dev routes at once on localhost)
  useEffect(() => {
    if (!authChecked || process.env.NODE_ENV !== 'production') return;
    const pathsToWarm = menuItems.map((m) => m.path).filter((p) => p !== pathname);
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];

    const startPrefetch = () => {
      pathsToWarm.forEach((p, idx) => {
        const t = setTimeout(() => {
          if (!cancelled) {
            try {
              router.prefetch(p);
            } catch {}
          }
        }, idx * 140);
        timers.push(t);
      });
    };

    const idleApi = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    let idleId: number | null = null;
    if (typeof idleApi.requestIdleCallback === 'function') {
      idleId = idleApi.requestIdleCallback(startPrefetch, { timeout: 1500 });
    } else {
      timers.push(setTimeout(startPrefetch, 400));
    }

    return () => {
      cancelled = true;
      if (idleId !== null && typeof idleApi.cancelIdleCallback === 'function') {
        idleApi.cancelIdleCallback(idleId);
      }
      timers.forEach((t) => clearTimeout(t));
    };
  }, [authChecked, menuItems, router]);

  const handleNavHover = useCallback(
    (path: string) => {
      if (path === pathname) return;
      try {
        router.prefetch(path);
      } catch {}
      prefetchAdminModuleData(path);
    },
    [pathname, router]
  );

  const activeNavPath = pendingPath ?? pathname;

  // Don't render children until server auth is confirmed
  if (!authChecked) {
    return (
      <div style={{
        minHeight: '100vh', display: 'flex', alignItems: 'center',
        justifyContent: 'center', background: 'var(--bg-page)', color: 'var(--text-secondary)',
        fontSize: '0.88rem', fontFamily: 'Jost, sans-serif'
      }}>
        <span style={{ opacity: 0.85 }}>Verifying session…</span>
      </div>
    );
  }

  return (
    <div className={styles.adminLayout}>
      {/* Mobile Drawer Backdrop */}
      <div
        className={`${styles.mobileBackdrop} ${mobileOpen ? styles.mobileBackdropOpen : ''}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden={!mobileOpen}
      />

      <aside className={`${styles.sidebar} ${collapsed ? styles.sidebarCollapsed : ''} ${mobileOpen ? styles.mobileOpen : ''}`}>
        <div className={styles.sbLogo}>
          <div className={styles.sbBrandGroup}>
            <div className={styles.sbSeal} style={{ overflow: 'hidden' }}>
              {systemLogo ? (
                <img src={systemLogo} alt="System Logo" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              ) : (
                <BrandCrestIcon size={18} />
              )}
            </div>
            <div className={styles.sbTitle}>
              <h3>ETERNAL REST</h3>
              <p>Jasaan Admin Portal</p>
            </div>
          </div>
          <button
            type="button"
            className={styles.sidebarToggle}
            onClick={toggleSidebar}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRightIcon size={13} /> : <ChevronLeftIcon size={13} />}
          </button>
          <button
            type="button"
            className={styles.mobileCloseBtn}
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" width="20" height="20" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <nav className={styles.sbNav}>
          <div className={styles.navLabel}>MENU</div>
          {menuItems.map((item) => (
            <Link
              key={item.path}
              href={item.path}
              prefetch={true}
              onMouseEnter={() => handleNavHover(item.path)}
              onFocus={() => handleNavHover(item.path)}
              onClick={() => {
                setMobileOpen(false);
                if (item.path !== pathname) {
                  setPendingPath(item.path);
                  prefetchAdminModuleData(item.path);
                }
              }}
              className={`${styles.navItem} ${activeNavPath === item.path ? styles.navItemActive : ''}`}
              title={collapsed ? item.name : undefined}
            >
              <span className={styles.navIcon}>{item.icon}</span>
              <span className={styles.navItemText}>{item.name}</span>
            </Link>
          ))}
        </nav>

        <div className={styles.sbFooter}>
          <div className={styles.sbAppearance}>
            <div className={styles.sbFooterLabel}>APPEARANCE</div>
            <div className={styles.sbThemeRow} role="group" aria-label="Appearance theme">
              {(['light', 'dark'] as const).map((value) => {
                const isSelected = activeThemeMode === value;
                return (
                  <button
                    key={value}
                    type="button"
                    className={`${styles.sbThemeBtn} ${isSelected ? styles.sbThemeBtnActive : ''}`}
                    onClick={() => setThemeMode(value, 'admin')}
                    aria-pressed={isSelected}
                  >
                    {value === 'light' ? (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="13" height="13" aria-hidden="true">
                        <circle cx="12" cy="12" r="5" />
                        <line x1="12" y1="1" x2="12" y2="3" />
                        <line x1="12" y1="21" x2="12" y2="23" />
                        <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                        <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                        <line x1="1" y1="12" x2="3" y2="12" />
                        <line x1="21" y1="12" x2="23" y2="12" />
                        <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                        <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="13" height="13" aria-hidden="true">
                        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                      </svg>
                    )}
                    <span>{value.toUpperCase()}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.sbBottom} ref={logoutContainerRef}>
            {showLogout && (
              <div className={styles.logoutMenu}>
                <div className={styles.logoutItem} onClick={() => handleLogout('manual')}>
                  <SignOutIcon size={16} /> Sign out
                </div>
              </div>
            )}
            <div className={styles.sbProfile} onClick={() => setShowLogout(!showLogout)}>
              <div className={styles.sbAvatar} style={{ overflow: 'hidden' }}>
                {adminProfile?.avatar ? (
                  <img src={adminProfile.avatar} alt="Admin Avatar" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                ) : adminProfile?.name
                  ? adminProfile.name
                    .split(' ')
                    .map((n) => n[0])
                    .slice(0, 2)
                    .join('')
                    .toUpperCase()
                  : 'AD'}
              </div>
              <div className={styles.sbPinfo}>
                <p>{adminProfile?.name || 'Admin Jasaan'}</p>
                <span>{adminProfile?.role || 'Super Administrator'}</span>
              </div>
            </div>
          </div>

          <div className={styles.sbFooterNote}>Municipality of Jasaan · MEEDO</div>
        </div>
      </aside>

      <div className={`${styles.mainContent} ${collapsed ? styles.mainExpanded : ''}`}>
        {pendingPath && <div className={styles.navProgressBar} aria-hidden="true" />}
        <div className={styles.topbar}>
          <div className={styles.mobileMenuBtn} onClick={toggleMobile} aria-label="Toggle navigation menu">
            <MenuHamburgerIcon size={18} />
          </div>
          <div className={styles.topbarTitle}>
            <h2>{systemName}</h2>
          </div>
          <ThemeHeaderControls variant="topbar" />
          <AdminNotificationBell adminEmail={adminProfile?.email} />
        </div>

        <div className={styles.contentWrapper}>
          {children}
        </div>
      </div>
    </div>
  );
}
