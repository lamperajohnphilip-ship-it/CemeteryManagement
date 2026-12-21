'use client';

import { hasFreshAdminClientCache, setAdminClientCache } from './admin-client-cache';

const inFlightPrefetches = new Set<string>();

/**
 * Deduplicated, non-blocking background data pre-warmer for Admin sidebar modules.
 * Called on sidebar hover/focus so data is often already cached in memory
 * before the click completes. Never blocks navigation and silently ignores errors.
 */
export function prefetchAdminModuleData(path: string): void {
  if (typeof window === 'undefined') return;
  if (inFlightPrefetches.has(path)) return;

  if (path === '/admin/dashboard') {
    const key = 'overview:all:ALL';
    if (hasFreshAdminClientCache(key, 120_000)) return;
    inFlightPrefetches.add(path);
    import('../app/actions/analytics')
      .then(({ getCemeteryOverviewAnalytics }) =>
        getCemeteryOverviewAnalytics({
          includeArchived: false,
          yearStart: null,
          yearEnd: null,
          sectionBlock: null,
        })
      )
      .then((res) => {
        if (res.success && res.data) {
          setAdminClientCache(key, res.data);
        }
      })
      .catch(() => {})
      .finally(() => {
        inFlightPrefetches.delete(path);
      });
    return;
  }

  if (path === '/admin/payment-records') {
    const key = 'payments:standalone';
    if (hasFreshAdminClientCache(key, 120_000)) return;
    inFlightPrefetches.add(path);
    import('../app/actions/payments')
      .then(({ getStandalonePaymentRecords }) =>
        getStandalonePaymentRecords({ bypassCache: false })
      )
      .then((res) => {
        if (res.success && 'records' in res) {
          setAdminClientCache(key, {
            records: res.records || [],
            currentCalendarYear: res.currentCalendarYear || new Date().getFullYear(),
            todayIso: res.todayIso || new Date().toISOString().split('T')[0] || '',
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        inFlightPrefetches.delete(path);
      });
    return;
  }

  if (path === '/admin/announcements') {
    const key = 'announcements:list';
    if (hasFreshAdminClientCache(key, 120_000)) return;
    inFlightPrefetches.add(path);
    import('../app/actions/announcements')
      .then(({ getAnnouncements }) => getAnnouncements(false))
      .then((res) => {
        if (res.success && res.announcements) {
          setAdminClientCache(key, res.announcements);
        }
      })
      .catch(() => {})
      .finally(() => {
        inFlightPrefetches.delete(path);
      });
    return;
  }

  if (path === '/admin/reports') {
    const key = 'feedback:list';
    if (hasFreshAdminClientCache(key, 120_000)) return;
    inFlightPrefetches.add(path);
    fetch('/api/feedback', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.feedback)) {
          setAdminClientCache(key, data.feedback);
        } else if (Array.isArray(data)) {
          setAdminClientCache(key, data);
        }
      })
      .catch(() => {})
      .finally(() => {
        inFlightPrefetches.delete(path);
      });
    return;
  }

  if (path === '/admin/settings') {
    const key = 'settings:page-data';
    if (hasFreshAdminClientCache(key, 120_000)) return;
    inFlightPrefetches.add(path);
    import('../app/actions/settings')
      .then(({ getSettingsData, getCemeteryOperationalDiagnostics }) =>
        Promise.all([getSettingsData(), getCemeteryOperationalDiagnostics()])
      )
      .then(([res, diagRes]) => {
        if (res.success && res.settings) {
          setAdminClientCache(key, { res, diagRes });
        }
      })
      .catch(() => {})
      .finally(() => {
        inFlightPrefetches.delete(path);
      });
  }
}
