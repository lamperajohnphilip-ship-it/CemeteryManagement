import { NextResponse } from 'next/server';
import {
  createBuiltinCaptchaChallenge,
  getCaptchaServerConfig,
  type CaptchaAction,
} from '../../../../../lib/captcha';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID_ACTIONS = new Set<CaptchaAction>([
  'admin_login',
  'admin_forgot_password',
  'user_login',
]);

/**
 * GET /api/auth/captcha/challenge?action=admin_login|admin_forgot_password
 * Returns the active CAPTCHA provider config (never exposing secret keys).
 * For built-in cryptographic CAPTCHA, generates a single-use, 3-minute expiring SVG challenge.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const rawAction = (url.searchParams.get('action') || 'admin_login') as CaptchaAction;
    const action: CaptchaAction = VALID_ACTIONS.has(rawAction) ? rawAction : 'admin_login';

    const cfg = getCaptchaServerConfig();
    const requestHost =
      request.headers.get('x-forwarded-host') ||
      request.headers.get('host') ||
      url.host ||
      '';

    if (cfg.provider === 'turnstile' && cfg.siteKey) {
      return NextResponse.json(
        {
          provider: 'turnstile',
          siteKey: cfg.siteKey,
          action,
        },
        {
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate',
          },
        }
      );
    }

    if (cfg.provider === 'recaptcha' && cfg.siteKey) {
      return NextResponse.json(
        {
          provider: 'recaptcha',
          siteKey: cfg.siteKey,
          action,
        },
        {
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate',
          },
        }
      );
    }

    const challenge = createBuiltinCaptchaChallenge({ action, requestHost });
    return NextResponse.json(
      {
        provider: 'builtin',
        token: challenge.token,
        imageDataUri: challenge.imageDataUri,
        expiresAt: challenge.expiresAt,
        ttlSeconds: challenge.ttlSeconds,
        action,
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      }
    );
  } catch (err) {
    console.error('[CAPTCHA Challenge Error]:', err);
    return NextResponse.json(
      { error: 'Unable to initialize security CAPTCHA challenge.' },
      { status: 500 }
    );
  }
}
