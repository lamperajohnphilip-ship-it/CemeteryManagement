'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import styles from './layout.module.css';
import { ThemeHeaderControls } from '../../../components/ThemeCustomizer';
import { useTheme } from '../../../components/ThemeProvider';
import AdminNotificationBell from '../../../components/AdminNotificationBell';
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
  const pathname = usePathname();
  const router = useRouter();
  const { setAdminAccountKey } = useTheme();

  const [adminProfile, setAdminProfile] = useState<{ name?: string; email?: string; role?: string; avatar?: string | null } | null>(null);
  const [systemLogo, setSystemLogo] = useState<string | null>(null);

  const toggleSidebar = useCallback(() => setCollapsed((c) => !c), []);
  const toggleMobile = useCallback(() => setMobileOpen((m) => !m), []);

  // Load municipal logo from public settings & react immediately to Settings updates
  useEffect(() => {
    const loadBranding = () => {
      fetch('/api/settings/public', { cache: 'no-store' })
        .then((res) => res.json())
        .then((data) => {
          if (data && 'systemLogo' in data) {
            setSystemLogo(data.systemLogo || null);
          }
        })
        .catch(() => { });
    };
    loadBranding();

    const onBrandUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ systemLogo?: string | null }>).detail;
      if (detail && 'systemLogo' in detail) {
        setSystemLogo(detail.systemLogo ?? null);
      } else {
        loadBranding();
      }
    };
    const onProfileUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ name?: string; role?: string; avatar?: string | null }>).detail;
      if (detail) {
        setAdminProfile((prev) => ({ ...prev, ...detail }));
      }
    };

    window.addEventListener('eternalrest:branding-updated', onBrandUpdate);
    window.addEventListener('eternalrest:profile-updated', onProfileUpdate);
    return () => {
      window.removeEventListener('eternalrest:branding-updated', onBrandUpdate);
      window.removeEventListener('eternalrest:profile-updated', onProfileUpdate);
    };
  }, []);

  // ── Server-Verified Auth Guard & Per-Account Theme Scoping ─────
  useEffect(() => {
    let isMounted = true;
    import('../../actions/auth')
      .then(({ getAdminSessionProfile }) => getAdminSessionProfile())
      .then((prof) => {
        if (!isMounted) return;
        if (prof) {
          let cachedAvatar: string | null = null;
          try {
            const cached = localStorage.getItem('adminProfile');
            if (cached) cachedAvatar = JSON.parse(cached)?.avatar || null;
          } catch { }
          setAdminProfile({ ...prof, avatar: cachedAvatar });
          const accountId = (prof as { email?: string; name?: string }).email || prof.name || null;
          if (accountId) {
            setAdminAccountKey(accountId);
          }
          setAuthChecked(true);
        } else {
          router.replace('/admin-log');
        }
      })
      .catch(() => {
        if (isMounted) router.replace('/admin-log');
      });

    return () => {
      isMounted = false;
    };
  }, [router, setAdminAccountKey]);

  useEffect(() => {
    if (!authChecked) return;

    const timeoutMinutes = 60;
    let lastActivity = Date.now();
    const updateActivity = () => {
      lastActivity = Date.now();
    };

    const interval = setInterval(() => {
      const elapsed = Date.now() - lastActivity;
      if (elapsed > timeoutMinutes * 60 * 1000) {
        handleLogout();
      }
    }, 30000);

    const events = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, updateActivity, { passive: true }));

    return () => {
      clearInterval(interval);
      events.forEach((ev) => window.removeEventListener(ev, updateActivity));
    };
  }, [authChecked]);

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
      { name: 'CEMETERY OVERVIEW', path: '/admin/cemetery-overview', icon: <OverviewIcon size={17} /> },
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

  const handleLogout = useCallback(async () => {
    localStorage.removeItem('adminProfile');
    try {
      const { logoutAdmin } = await import('../../actions/auth');
      await logoutAdmin();
    } catch { }
    router.replace('/admin-log');
  }, [router]);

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
      <div className={`${styles.sidebar} ${collapsed ? styles.sidebarCollapsed : ''} ${mobileOpen ? styles.mobileOpen : ''}`}>
        <div className={styles.sbLogo}>
          <div className={styles.sbSeal} style={{ overflow: 'hidden' }}>
            {systemLogo ? (
              <img src={systemLogo} alt="System Logo" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            ) : (
              <BrandCrestIcon size={20} />
            )}
          </div>
          <div className={styles.sbTitle}>
            <h3>CemeteryMS</h3>
            <p>Jasaan Admin Portal</p>
          </div>
          <div className={styles.sidebarToggle} onClick={toggleSidebar} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {collapsed ? <ChevronRightIcon size={13} /> : <ChevronLeftIcon size={13} />}
          </div>
        </div>

        <nav className={styles.sbNav}>
          <div className={styles.navLabel}>MANAGEMENT</div>
          {menuItems.map((item) => (
            <Link
              key={item.path}
              href={item.path}
              className={`${styles.navItem} ${pathname === item.path ? styles.navItemActive : ''}`}
            >
              <span className={styles.navIcon}>{item.icon}</span>
              <span>{item.name}</span>
            </Link>
          ))}
        </nav>

        <div className={styles.sbBottom}>
          {showLogout && (
            <div className={styles.logoutMenu}>
              <div className={styles.logoutItem} onClick={handleLogout}>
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
      </div>

      <div className={`${styles.mainContent} ${collapsed ? styles.mainExpanded : ''}`}>
        <div className={styles.topbar}>
          <div className={styles.mobileMenuBtn} onClick={toggleMobile} aria-label="Toggle navigation menu">
            <MenuHamburgerIcon size={18} />
          </div>
          <div className={styles.topbarTitle}>
            <h2>Jasaan Public Cemetery</h2>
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
