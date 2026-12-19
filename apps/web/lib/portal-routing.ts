export type PortalMode = 'both' | 'user' | 'admin';

function normalizeHost(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .split(',')[0]!
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]!
    .split(':')[0]!
    .trim();
}

function parseHostList(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((h) => normalizeHost(h))
    .filter(Boolean);
}

function isLocalDevHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0';
}

/**
 * Resolves whether the current request should operate as:
 * - 'admin': Admin Portal only (root "/" opens /admin-log, public user pages blocked/redirected)
 * - 'user':  Public/User Portal only (/admin* and /admin-log* return 404)
 * - 'both':  Both portals accessible on the same host (default for local dev)
 *
 * Supports two production deployment topologies:
 * 1. Separate Vercel deployments: set PORTAL_MODE=user on the User project and PORTAL_MODE=admin on the Admin project.
 * 2. Separate subdomains on one deployment: set ADMIN_HOSTNAME=admin.yourdomain.com (and optional USER_HOSTNAME=yourdomain.com).
 */
export function resolveActivePortalMode(requestHost: string): PortalMode {
  const explicitMode = (process.env.PORTAL_MODE || '').trim().toLowerCase();
  if (explicitMode === 'admin') return 'admin';
  if (explicitMode === 'user') return 'user';
  if (explicitMode === 'both') return 'both';

  const cleanHost = normalizeHost(requestHost);
  const adminHosts = parseHostList(process.env.ADMIN_HOSTNAME || process.env.ADMIN_HOSTNAMES);
  const userHosts = parseHostList(process.env.USER_HOSTNAME || process.env.USER_HOSTNAMES);

  if (adminHosts.length > 0 && cleanHost && adminHosts.includes(cleanHost)) {
    return 'admin';
  }

  if (userHosts.length > 0 && cleanHost && userHosts.includes(cleanHost)) {
    return 'user';
  }

  // If ADMIN_HOSTNAME is configured for a custom domain deployment, treat other non-local hosts as user portal
  if (adminHosts.length > 0 && cleanHost && !isLocalDevHost(cleanHost)) {
    return 'user';
  }

  return 'both';
}

export function isAdminPath(pathname: string): boolean {
  return (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/admin-log' ||
    pathname.startsWith('/admin-log/') ||
    pathname === '/api/admin' ||
    pathname.startsWith('/api/admin/') ||
    pathname === '/api/auth/captcha' ||
    pathname.startsWith('/api/auth/captcha/')
  );
}

export function isPublicUserPagePath(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/home' ||
    pathname.startsWith('/home/') ||
    pathname === '/dashboard' ||
    pathname.startsWith('/dashboard/') ||
    pathname === '/inquiries' ||
    pathname.startsWith('/inquiries/') ||
    pathname === '/grave-mapping' ||
    pathname.startsWith('/grave-mapping/') ||
    pathname === '/announcements' ||
    pathname.startsWith('/announcements/') ||
    pathname === '/about-us' ||
    pathname.startsWith('/about-us/') ||
    pathname === '/contact-us' ||
    pathname.startsWith('/contact-us/') ||
    pathname === '/threejs-demo' ||
    pathname.startsWith('/threejs-demo/')
  );
}

export function getPublicPortalRedirectUrl(): string | null {
  const raw = (process.env.USER_PUBLIC_URL || process.env.NEXT_PUBLIC_USER_PORTAL_URL || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    return u.origin;
  } catch {
    return null;
  }
}
