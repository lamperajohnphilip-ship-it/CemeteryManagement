'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import styles from './Navigation.module.css';

export default function Navigation() {
  const pathname = usePathname();
  const [isMobileApp, setIsMobileApp] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [maintenance, setMaintenance] = useState<{ mode: boolean; message: string } | null>(null);

  // Load and set theme from localStorage on mount
  useEffect(() => {
    const savedTheme = (localStorage.getItem('adminTheme') as 'dark' | 'light') || 'dark';
    setTheme(savedTheme);
    document.documentElement.setAttribute('data-theme', savedTheme);
  }, []);

  const handleThemeChange = (newTheme: 'dark' | 'light') => {
    setTheme(newTheme);
    localStorage.setItem('adminTheme', newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
  };

  // Detect if running inside the mobile app webview
  useEffect(() => {
    if (typeof window !== 'undefined' && window.navigator?.userAgent?.includes('CemeteryManagementMobile')) {
      setIsMobileApp(true);
    }
  }, []);

  // Fetch maintenance mode settings
  useEffect(() => {
    fetch('/api/settings/public')
      .then((res) => res.json())
      .then((data) => {
        if (data && data.maintenanceMode) {
          setMaintenance({ mode: true, message: data.maintenanceMessage || 'System maintenance in progress.' });
        }
      })
      .catch(() => {});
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
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() => handleThemeChange(theme === 'dark' ? 'light' : 'dark')}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            >
              {theme === 'dark' ? (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  className={styles.actionIcon}
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
                </svg>
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  className={styles.actionIcon}
                  aria-hidden="true"
                >
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              )}
              <span>{theme === 'dark' ? 'LIGHT' : 'DARK'}</span>
            </button>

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
