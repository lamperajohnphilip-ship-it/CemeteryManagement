import { NextResponse, type NextRequest } from 'next/server';
import { inspectSessionToken, SESSION_COOKIE_NAME } from './lib/auth';
import {
  resolveActivePortalMode,
  isAdminPath,
  isPublicUserPagePath,
  getPublicPortalRedirectUrl,
} from './lib/portal-routing';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function applySecurityHeaders(response: NextResponse, strictNoReferrer = false) {
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set(
    'Referrer-Policy',
    strictNoReferrer ? 'no-referrer' : 'strict-origin-when-cross-origin'
  );
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  return response;
}

function isSameOriginMutation(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();

  if (!origin) {
    return true;
  }

  try {
    const parsedOrigin = new URL(origin);
    if (!host) return false;
    return parsedOrigin.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const requestHost =
    request.headers.get('x-forwarded-host') ||
    request.headers.get('host') ||
    request.nextUrl.host ||
    '';

  // ── 0. Separate Admin & User Portal Host / Mode Enforcement ───────────────
  const activePortal = resolveActivePortalMode(requestHost);

  if (activePortal === 'user' && isAdminPath(pathname)) {
    // Public/User link must never expose Admin Login, Admin Portal, or Admin APIs
    if (pathname.startsWith('/api/')) {
      return applySecurityHeaders(
        NextResponse.json({ success: false, error: 'Not Found' }, { status: 404 })
      );
    }
    return applySecurityHeaders(
      new NextResponse('404 — Page Not Found', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    );
  }

  if (activePortal === 'admin' && isPublicUserPagePath(pathname)) {
    // Admin link opens straight to manual Admin Sign-In ("/" -> "/admin-log")
    if (pathname === '/') {
      return applySecurityHeaders(NextResponse.redirect(new URL('/admin-log', request.url), 307));
    }
    const publicOrigin = getPublicPortalRedirectUrl();
    if (publicOrigin) {
      return NextResponse.redirect(new URL(pathname, publicOrigin), 307);
    }
    return applySecurityHeaders(NextResponse.redirect(new URL('/admin-log', request.url), 307));
  }

  // Only run admin guards & strict no-store headers on admin/admin-log routes
  const isAdminRouteScope =
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/admin-log' ||
    pathname.startsWith('/admin-log/') ||
    pathname.startsWith('/api/admin');

  if (!isAdminRouteScope) {
    return NextResponse.next();
  }

  // ── Backward Compatibility: Redirect misspelled archive route ─────────────
  if (pathname === '/admin/archieve' || pathname.startsWith('/admin/archieve/')) {
    const newPath = pathname.replace('/admin/archieve', '/admin/archive');
    return NextResponse.redirect(new URL(newPath, request.url), 308);
  }

  // ── Backward Compatibility: Redirect legacy cemetery-overview route ──────
  if (pathname === '/admin/cemetery-overview' || pathname.startsWith('/admin/cemetery-overview/')) {
    const newPath = pathname.replace('/admin/cemetery-overview', '/admin/dashboard');
    return NextResponse.redirect(new URL(newPath, request.url), 308);
  }

  // ── Redirect Admin Root to Dashboard (Protected below) ────────────────────
  if (pathname === '/admin' || pathname === '/admin/') {
    const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const inspected = token
      ? await inspectSessionToken(token)
      : { status: 'invalid' as const, session: null };
    if (inspected.status !== 'valid') {
      const loginUrl = new URL('/admin-log', request.url);
      if (inspected.status === 'expired') {
        loginUrl.searchParams.set('reason', 'expired');
      }
      const res = NextResponse.redirect(loginUrl);
      if (token) {
        res.cookies.set(SESSION_COOKIE_NAME, '', {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'strict',
          path: '/',
          maxAge: 0,
        });
      }
      return applySecurityHeaders(res);
    }
    return NextResponse.redirect(new URL('/admin/dashboard', request.url), 307);
  }

  // ── Admin Login & Password Reset Pages (NO Automatic Login Redirect!) ─────
  if (pathname === '/admin-log' || pathname.startsWith('/admin-log/')) {
    const isResetPage = pathname.startsWith('/admin-log/reset-password');
    return applySecurityHeaders(NextResponse.next(), isResetPage);
  }

  // ── Admin Gmail API OAuth Callback (Cross-site GET from accounts.google.com) ─
  // SameSite=Strict session cookies are omitted on cross-site redirects from Google;
  // this endpoint enforces its own HMAC-SHA256 single-use HttpOnly SameSite=Lax OAuth state + PKCE + JTI check.
  if (pathname === '/api/admin/gmail/callback' && request.method === 'GET') {
    return applySecurityHeaders(NextResponse.next(), true);
  }

  // ── Admin Route & Admin API Protection Guard ──────────────────────────────
  const isAdminPage = pathname.startsWith('/admin') && !pathname.startsWith('/admin-log');
  const isAdminApi = pathname.startsWith('/api/admin');

  if (isAdminPage || isAdminApi) {
    // CSRF Origin verification on mutating Admin API endpoints
    if (isAdminApi && MUTATING_METHODS.has(request.method) && !isSameOriginMutation(request)) {
      return applySecurityHeaders(
        NextResponse.json(
          {
            success: false,
            error: 'Forbidden: Cross-site request blocked by CSRF protection.',
          },
          { status: 403 }
        )
      );
    }

    const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    const inspected = token
      ? await inspectSessionToken(token)
      : { status: 'invalid' as const, session: null };

    if (inspected.status !== 'valid') {
      if (isAdminApi) {
        const res = NextResponse.json(
          {
            success: false,
            expired: inspected.status === 'expired',
            error:
              inspected.status === 'expired'
                ? 'Unauthorized: Administrator session has expired. Please sign in again.'
                : 'Unauthorized: Administrator authentication required.',
          },
          { status: 401 }
        );
        if (token) {
          res.cookies.set(SESSION_COOKIE_NAME, '', {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            path: '/',
            maxAge: 0,
          });
        }
        return applySecurityHeaders(res);
      }

      // Page request -> Clear stale cookie & redirect to login page
      const loginUrl = new URL('/admin-log', request.url);
      loginUrl.searchParams.set('redirect', pathname);
      if (inspected.status === 'expired') {
        loginUrl.searchParams.set('reason', 'expired');
      }
      const res = NextResponse.redirect(loginUrl);
      if (token) {
        res.cookies.set(SESSION_COOKIE_NAME, '', {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'strict',
          path: '/',
          maxAge: 0,
        });
      }
      return applySecurityHeaders(res);
    }
  }

  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: [
    // Match all pages and APIs except Next.js internals and static files
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|woff2?)$).*)',
  ],
};
