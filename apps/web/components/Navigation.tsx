'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import styles from './Navigation.module.css';
import { ThemeHeaderControls } from './ThemeCustomizer';
import { useTheme } from './ThemeProvider';
export default function Navigation() {
  const pathname = usePathname();
  const { mode: activeThemeMode, setMode: setThemeMode } = useTheme();
  const [isMobileApp, setIsMobileApp] = useState(false);
  const [maintenance, setMaintenance] = useState<{ mode: boolean; message: string } | null>(null);
  const [systemLogo, setSystemLogo] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Detect if running inside the mobile app webview
  useEffect(() => {
    if (typeof window !== 'undefined' && window.navigator?.userAgent?.includes('CemeteryManagementMobile')) {
      setIsMobileApp(true);
    }
  }, []);

  // Close mobile sidebar whenever route changes
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  // Lock body scroll & support Escape key / desktop resize auto-close when sidebar is open
  useEffect(() => {
    if (!mobileMenuOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };

    const handleResize = () => {
      if (window.innerWidth > 860) {
        setMobileMenuOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [mobileMenuOpen]);

  // Fetch public system settings (branding logo + maintenance mode)
  useEffect(() => {
    const loadPublicSettings = () => {
      fetch('/api/settings/public', { cache: 'no-store' })
        .then((res) => res.json())
        .then((data) => {
          if (data) {
            setSystemLogo(data.systemLogo || null);
            if (data.maintenanceMode) {
              setMaintenance({ mode: true, message: data.maintenanceMessage || 'System maintenance in progress.' });
            } else {
              setMaintenance(null);
            }
          }
        })
        .catch(() => { });
    };

    loadPublicSettings();
    const onBrandUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ systemLogo?: string | null }>).detail;
      if (detail && 'systemLogo' in detail) {
        setSystemLogo(detail.systemLogo ?? null);
      } else {
        loadPublicSettings();
      }
    };
    window.addEventListener('eternalrest:branding-updated', onBrandUpdate);
    return () => window.removeEventListener('eternalrest:branding-updated', onBrandUpdate);
  }, []);

  // Hide user navigation on admin pages and inside mobile wrapper
  if (pathname.startsWith('/admin') || isMobileApp) {
    return null;
  }

  const navItems = [
    { name: 'HOME', path: '/home' },
    { name: 'INQUIRIES', path: '/inquiries' },
    { name: 'GRAVE MAPPING', path: '/grave-mapping' },
    { name: 'ANNOUNCEMENTS', path: '/announcements' },
    { name: 'ABOUT US', path: '/about-us' },
    { name: 'CONTACT US', path: '/contact-us' },
  ];

  const isItemActive = (itemPath: string) => {
    if (itemPath === '/home') {
      return pathname === '/home' || pathname === '/';
    }
    return pathname === itemPath || pathname.startsWith(itemPath + '/');
  };

  const renderNavIcon = (path: string) => {
    switch (path) {
      case '/home':
        return (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={styles.sidebarItemIcon} aria-hidden="true">
            <path d="M3 10.5L12 3l9 7.5" />
            <path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5" />
          </svg>
        );
      case '/inquiries':
        return (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={styles.sidebarItemIcon} aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
        );
      case '/grave-mapping':
        return (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={styles.sidebarItemIcon} aria-hidden="true">
            <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
            <line x1="9" y1="3" x2="9" y2="18" />
            <line x1="15" y1="6" x2="15" y2="21" />
          </svg>
        );
      case '/announcements':
        return (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={styles.sidebarItemIcon} aria-hidden="true">
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
            <path d="M13.73 21a2 2 0 0 1-3.46 0" />
          </svg>
        );
      case '/about-us':
        return (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={styles.sidebarItemIcon} aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <line x1="12" y1="16" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
        );
      case '/contact-us':
        return (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={styles.sidebarItemIcon} aria-hidden="true">
            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.58 2.81.7A2 2 0 0 1 22 16.92z" />
          </svg>
        );
      default:
        return null;
    }
  };

  return (
    <>
      {maintenance?.mode && (
        <div className={styles.maintenanceBanner}>
          <span>⚠️</span>
          <span>
            <strong>Scheduled System Maintenance:</strong> {maintenance.message}
          </span>
        </div>
      )}

      <header className={styles.header}>
        <nav className={styles.nav} aria-label="Main navigation">
          {/* Left: Mobile Sidebar Toggle + Brand / Logo */}
          <div className={styles.navBrand}>
            <button
              type="button"
              className={styles.mobileMenuBtn}
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-user-sidebar"
            >
              {mobileMenuOpen ? (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" width="22" height="22" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" width="22" height="22" aria-hidden="true">
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </svg>
              )}
            </button>

            <Link href="/home" className={styles.navLogo} aria-label="Eternal Rest Home">
              {systemLogo ? (
                <img src={systemLogo} alt="Eternal Rest Logo" className={styles.logoImg} />
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  className={styles.logoIcon}
                  aria-hidden="true"
                >
                  <path d="M12 2C8 2 5 5 5 9c0 5 7 13 7 13s7-8 7-13c0-4-3-7-7-7z" />
                  <circle cx="12" cy="9" r="2.5" />
                </svg>
              )}
              <span className={styles.logoText}>ETERNAL REST</span>
            </Link>
          </div>

          {/* Center Navigation Links (Desktop Horizontal Row Only) */}
          <div className={styles.navMenu}>
            <div className={styles.navLinksScroll}>
              {navItems.map((item) => {
                const active = isItemActive(item.path);
                return (
                  <Link
                    key={item.name}
                    href={item.path}
                    className={`${styles.navLink} ${active ? styles.navLinkActive : ''}`}
                  >
                    <span>{item.name}</span>
                    {active && <span className={styles.activeUnderline} />}
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Right Action Buttons */}
          <div className={styles.navActions}>
            <ThemeHeaderControls variant="navbar" />
          </div>
        </nav>
      </header>

      {/* Mobile Slide-Out Sidebar Backdrop */}
      <div
        className={`${styles.mobileBackdrop} ${mobileMenuOpen ? styles.mobileBackdropOpen : ''}`}
        onClick={() => setMobileMenuOpen(false)}
        aria-hidden={!mobileMenuOpen}
      />

      {/* Mobile Slide-Out Sidebar Drawer */}
      <aside
        id="mobile-user-sidebar"
        className={`${styles.mobileSidebar} ${mobileMenuOpen ? styles.mobileSidebarOpen : ''}`}
        aria-label="Mobile navigation sidebar"
        aria-hidden={!mobileMenuOpen}
      >
        <div className={styles.sidebarHeader}>
          <Link
            href="/home"
            className={styles.sidebarBrand}
            onClick={() => setMobileMenuOpen(false)}
          >
            {systemLogo ? (
              <img src={systemLogo} alt="Eternal Rest Logo" className={styles.logoImg} />
            ) : (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                className={styles.logoIcon}
                aria-hidden="true"
              >
                <path d="M12 2C8 2 5 5 5 9c0 5 7 13 7 13s7-8 7-13c0-4-3-7-7-7z" />
                <circle cx="12" cy="9" r="2.5" />
              </svg>
            )}
            <div className={styles.sidebarBrandText}>
              <span className={styles.sidebarBrandTitle}>ETERNAL REST</span>
              <span className={styles.sidebarBrandSub}>Jasaan Cemetery Portal</span>
            </div>
          </Link>

          <button
            type="button"
            className={styles.sidebarCloseBtn}
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation sidebar"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" width="20" height="20" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <nav className={styles.sidebarNav} aria-label="Portal modules">
          <div className={styles.sidebarSectionLabel}>MENU</div>
          {navItems.map((item) => {
            const active = isItemActive(item.path);
            return (
              <Link
                key={item.name}
                href={item.path}
                className={`${styles.sidebarLink} ${active ? styles.sidebarLinkActive : ''}`}
                onClick={() => setMobileMenuOpen(false)}
              >
                {renderNavIcon(item.path)}
                <span>{item.name}</span>
              </Link>
            );
          })}
        </nav>

        <div className={styles.sidebarFooter}>
          <div className={styles.sidebarAppearanceLabel}>APPEARANCE</div>
          <div className={styles.sidebarThemeRow} role="group" aria-label="Appearance theme">
            {(['light', 'dark'] as const).map((value) => {
              const isSelected = activeThemeMode === value;
              return (
                <button
                  key={value}
                  type="button"
                  className={`${styles.sidebarThemeBtn} ${isSelected ? styles.sidebarThemeBtnActive : ''}`}
                  onClick={() => setThemeMode(value, 'user')}
                  aria-pressed={isSelected}
                >
                  {value === 'light' ? (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14" aria-hidden="true">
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
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="14" height="14" aria-hidden="true">
                      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                    </svg>
                  )}
                  <span>{value.toUpperCase()}</span>
                </button>
              );
            })}
          </div>
          <div className={styles.sidebarFooterNote}>Municipality of Jasaan · MEEDO</div>
        </div>
      </aside>
    </>
  );
}
