'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import styles from './Navigation.module.css';
import { ThemeHeaderControls } from './ThemeCustomizer';

export default function Navigation() {
  const pathname = usePathname();
  const [isMobileApp, setIsMobileApp] = useState(false);
  const [maintenance, setMaintenance] = useState<{ mode: boolean; message: string } | null>(null);
  const [systemLogo, setSystemLogo] = useState<string | null>(null);

  // Detect if running inside the mobile app webview
  useEffect(() => {
    if (typeof window !== 'undefined' && window.navigator?.userAgent?.includes('CemeteryManagementMobile')) {
      setIsMobileApp(true);
    }
  }, []);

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
    { name: 'DASHBOARD', path: '/dashboard' },
    { name: 'INQUIRIES', path: '/inquiries' },
    { name: 'GRAVE MAPPING', path: '/grave-mapping' },
    { name: 'ANNOUNCEMENTS', path: '/announcements' },
    { name: 'ABOUT US', path: '/about-us' },
  ];

  const isItemActive = (itemPath: string) => {
    if (itemPath === '/dashboard') {
      return pathname === '/dashboard' || pathname === '/';
    }
    return pathname === itemPath || pathname.startsWith(itemPath + '/');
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
        <nav className={styles.nav}>
          {/* Left Brand / Logo */}
          <div className={styles.navBrand}>
            <Link href="/dashboard" className={styles.navLogo} aria-label="Eternal Rest Home">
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

          {/* Center Navigation Links (Horizontal Row) */}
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
            <Link href="/admin" className={styles.actionBtn} aria-label="Admin Portal">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                className={styles.actionIcon}
                aria-hidden="true"
              >
                <rect x="4" y="10" width="16" height="11" rx="2" />
                <path d="M8 10V7a4 4 0 0 1 8 0v3" />
              </svg>
              <span>ADMIN</span>
            </Link>
          </div>
        </nav>
      </header>
    </>
  );
}
