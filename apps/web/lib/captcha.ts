import crypto from 'crypto';

export type CaptchaProvider = 'turnstile' | 'recaptcha' | 'builtin';
export type CaptchaAction = 'admin_login' | 'admin_forgot_password' | 'user_login';

export interface CaptchaSubmission {
  provider?: CaptchaProvider;
  /** Third-party response token (Turnstile / reCAPTCHA) OR signed challenge token (builtin). */
  token: string;
  /** User-entered answer when provider === 'builtin'. */
  answer?: string;
}

export interface CaptchaVerificationResult {
  valid: boolean;
  provider: CaptchaProvider;
  reason?:
    | 'missing'
    | 'invalid_format'
    | 'expired'
    | 'reused'
    | 'hostname_mismatch'
    | 'action_mismatch'
    | 'incorrect'
    | 'provider_error';
  error?: string;
}

interface BuiltinChallengePayload {
  nonce: string;
  answerHash: string;
  action: CaptchaAction;
  host: string;
  iat: number;
  exp: number;
}

const CHALLENGE_TTL_MS = 3 * 60 * 1000; // 3 minutes strict expiration
const REPLAY_TTL_MS = 10 * 60 * 1000; // Remember consumed tokens/nonces for 10 minutes
const CAPTCHA_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Excludes ambiguous 0/O/1/I/L

const globalForCaptcha = globalThis as unknown as {
  __consumedCaptchaTokens?: Map<string, number>;
};

const consumedTokens =
  globalForCaptcha.__consumedCaptchaTokens ?? new Map<string, number>();
globalForCaptcha.__consumedCaptchaTokens = consumedTokens;

function pruneConsumedTokens(now: number) {
  if (consumedTokens.size < 64) return;
  for (const [hash, exp] of consumedTokens.entries()) {
    if (exp <= now) {
      consumedTokens.delete(hash);
    }
  }
}

function hashTokenForReplayGuard(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function isTokenConsumed(key: string, now: number): boolean {
  const exp = consumedTokens.get(key);
  if (!exp) return false;
  if (exp <= now) {
    consumedTokens.delete(key);
    return false;
  }
  return true;
}

function markTokenConsumed(key: string, now: number) {
  pruneConsumedTokens(now);
  consumedTokens.set(key, now + REPLAY_TTL_MS);
}

function getCaptchaSigningSecret(): string {
  const secret =
    process.env.CAPTCHA_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'CRITICAL SECURITY ERROR: SESSION_SECRET (or CAPTCHA_SECRET) must be set in production.'
    );
  }
  return 'dev-only-cemetery-captcha-secret-do-not-use-in-prod';
}

function hmacHex(data: string): string {
  return crypto
    .createHmac('sha256', getCaptchaSigningSecret())
    .update(data)
    .digest('base64url');
}

export function normalizeHostname(rawHost?: string | null): string {
  if (!rawHost) return '';
  return rawHost
    .split(',')[0]!
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]!
    .split(':')[0]!
    .trim();
}

export function getCaptchaServerConfig(): {
  provider: CaptchaProvider;
  siteKey: string | null;
  secretKey: string | null;
  allowedHostnames: string[];
} {
  const turnstileSite = (
    process.env.TURNSTILE_SITE_KEY ||
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ||
    ''
  ).trim();
  const turnstileSecret = (process.env.TURNSTILE_SECRET_KEY || '').trim();

  const recaptchaSite = (
    process.env.RECAPTCHA_SITE_KEY ||
    process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY ||
    ''
  ).trim();
  const recaptchaSecret = (process.env.RECAPTCHA_SECRET_KEY || '').trim();

  const allowedHostnames = (process.env.ALLOWED_CAPTCHA_HOSTNAMES || '')
    .split(',')
    .map((h) => normalizeHostname(h))
    .filter(Boolean);

  if (turnstileSite && turnstileSecret) {
    return {
      provider: 'turnstile',
      siteKey: turnstileSite,
      secretKey: turnstileSecret,
      allowedHostnames,
    };
  }

  if (recaptchaSite && recaptchaSecret) {
    return {
      provider: 'recaptcha',
      siteKey: recaptchaSite,
      secretKey: recaptchaSecret,
      allowedHostnames,
    };
  }

  return {
    provider: 'builtin',
    siteKey: null,
    secretKey: null,
    allowedHostnames,
  };
}

function isHostnamePermitted(
  verifiedHostname: string,
  expectedRequestHost: string,
  allowedHostnames: string[]
): boolean {
  const actual = normalizeHostname(verifiedHostname);
  if (!actual) return false;

  if (allowedHostnames.length > 0) {
    return allowedHostnames.includes(actual);
  }

  const expected = normalizeHostname(expectedRequestHost);
  if (!expected) return true;

  if (actual === expected) return true;
  // Allow localhost / 127.0.0.1 equivalence in non-production local dev
  if (
    process.env.NODE_ENV !== 'production' &&
    (actual === 'localhost' || actual === '127.0.0.1') &&
    (expected === 'localhost' || expected === '127.0.0.1')
  ) {
    return true;
  }
  return false;
}

/**
 * Generates a distorted, single-use, server-signed SVG security CAPTCHA challenge.
 * The plaintext answer is NEVER returned in JSON, HTML attributes, or logs.
 */
export function createBuiltinCaptchaChallenge(params: {
  action: CaptchaAction;
  requestHost: string;
}): {
  token: string;
  imageDataUri: string;
  expiresAt: number;
  ttlSeconds: number;
} {
  const chars: string[] = [];
  for (let i = 0; i < 6; i++) {
    const idx = crypto.randomInt(0, CAPTCHA_ALPHABET.length);
    chars.push(CAPTCHA_ALPHABET[idx]!);
  }
  const code = chars.join('');
  const nonce = crypto.randomBytes(16).toString('base64url');
  const now = Date.now();
  const expiresAt = now + CHALLENGE_TTL_MS;
  const host = normalizeHostname(params.requestHost);

  const answerHash = crypto
    .createHmac('sha256', getCaptchaSigningSecret())
    .update(`${nonce}:${code.toUpperCase()}`)
    .digest('hex');

  const payload: BuiltinChallengePayload = {
    nonce,
    answerHash,
    action: params.action,
    host,
    iat: now,
    exp: expiresAt,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = hmacHex(payloadB64);
  const token = `${payloadB64}.${sig}`;

  const svg = renderDistortedCaptchaSvg(chars);
  const imageDataUri = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;

  return {
    token,
    imageDataUri,
    expiresAt,
    ttlSeconds: Math.floor(CHALLENGE_TTL_MS / 1000),
  };
}

function renderDistortedCaptchaSvg(chars: string[]): string {
  const width = 168;
  const height = 46;
  const palette = ['#14532D', '#1B4332', '#1F5134', '#234C37', '#2D5942'];

  // Subtle anti-OCR background wave lines (clean, non-cluttered)
  const lines: string[] = [];
  for (let i = 0; i < 3; i++) {
    const y1 = crypto.randomInt(8, height - 8);
    const y2 = crypto.randomInt(8, height - 8);
    const cy1 = crypto.randomInt(4, height - 4);
    const cy2 = crypto.randomInt(4, height - 4);
    const stroke = palette[crypto.randomInt(0, palette.length)];
    lines.push(
      `<path d="M 0 ${y1} C 56 ${cy1}, 112 ${cy2}, ${width} ${y2}" fill="none" stroke="${stroke}" stroke-width="1" opacity="0.15" />`
    );
  }

  // Light subtle dots
  const dots: string[] = [];
  for (let i = 0; i < 16; i++) {
    const cx = crypto.randomInt(6, width - 6);
    const cy = crypto.randomInt(6, height - 6);
    const r = (0.8 + crypto.randomInt(0, 7) / 10).toFixed(1);
    dots.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="#14532D" opacity="0.14" />`);
  }

  // Crisp, readable security characters with gentle randomized tilt & vertical jitter
  const charElems: string[] = [];
  const startX = 16;
  const stepX = 24;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    const x = startX + i * stepX + crypto.randomInt(-2, 3);
    const y = 30 + crypto.randomInt(-3, 4);
    const rot = crypto.randomInt(-11, 12);
    const fontSize = crypto.randomInt(20, 23);
    const fill = palette[crypto.randomInt(0, palette.length)];
    charElems.push(
      `<text x="${x}" y="${y}" fill="${fill}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="${fontSize}" font-weight="700" transform="rotate(${rot} ${x} ${y})">${ch}</text>`
    );
  }

  // Delicate foreground security arc
  const fgY1 = crypto.randomInt(14, height - 14);
  const fgY2 = crypto.randomInt(14, height - 14);
  const fgCy = crypto.randomInt(10, height - 10);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<defs>`,
    `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">`,
    `<stop offset="0%" stop-color="#F6FAF7"/>`,
    `<stop offset="100%" stop-color="#EDF4EF"/>`,
    `</linearGradient>`,
    `</defs>`,
    `<rect width="${width}" height="${height}" rx="7" fill="url(#bg)"/>`,
    ...dots,
    ...lines,
    ...charElems,
    `<path d="M 8 ${fgY1} Q ${Math.round(width / 2)} ${fgCy} ${width - 8} ${fgY2}" fill="none" stroke="#8C6D2F" stroke-width="1" opacity="0.28"/>`,
    `</svg>`,
  ].join('');
}

function verifyBuiltinCaptcha(
  submission: CaptchaSubmission,
  expectedAction: CaptchaAction,
  expectedHost: string,
  allowedHostnames: string[]
): CaptchaVerificationResult {
  const now = Date.now();
  const token = (submission.token || '').trim();
  const answer = (submission.answer || '').trim().toUpperCase().replace(/\s+/g, '');

  if (!token || !answer) {
    return {
      valid: false,
      provider: 'builtin',
      reason: 'missing',
      error: 'Please complete the security CAPTCHA verification before continuing.',
    };
  }

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      valid: false,
      provider: 'builtin',
      reason: 'invalid_format',
      error: 'CAPTCHA challenge is invalid. Please refresh the challenge and try again.',
    };
  }

  const [payloadB64, providedSig] = parts;
  const expectedSig = hmacHex(payloadB64);
  const sigA = Buffer.from(providedSig, 'utf8');
  const sigB = Buffer.from(expectedSig, 'utf8');
  if (sigA.length !== sigB.length || !crypto.timingSafeEqual(sigA, sigB)) {
    return {
      valid: false,
      provider: 'builtin',
      reason: 'invalid_format',
      error: 'CAPTCHA signature validation failed. Please refresh and try again.',
    };
  }

  let payload: BuiltinChallengePayload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return {
      valid: false,
      provider: 'builtin',
      reason: 'invalid_format',
      error: 'CAPTCHA payload could not be read. Please refresh and try again.',
    };
  }

  if (!payload || !payload.nonce || !payload.answerHash || typeof payload.exp !== 'number') {
    return {
      valid: false,
      provider: 'builtin',
      reason: 'invalid_format',
      error: 'Invalid CAPTCHA challenge. Please refresh and try again.',
    };
  }

  const replayKey = `builtin:${payload.nonce}`;
  if (isTokenConsumed(replayKey, now)) {
    return {
      valid: false,
      provider: 'builtin',
      reason: 'reused',
      error: 'This CAPTCHA challenge was already used. A new challenge is required.',
    };
  }

  // Always consume nonce on first verification attempt (prevents brute-forcing a single challenge)
  markTokenConsumed(replayKey, now);

  if (payload.exp <= now) {
    return {
      valid: false,
      provider: 'builtin',
      reason: 'expired',
      error: 'CAPTCHA challenge expired. Please complete the new challenge.',
    };
  }

  if (payload.action !== expectedAction) {
    return {
      valid: false,
      provider: 'builtin',
      reason: 'action_mismatch',
      error: 'CAPTCHA challenge is not valid for this form. Please refresh and try again.',
    };
  }

  if (
    expectedHost &&
    payload.host &&
    !isHostnamePermitted(payload.host, expectedHost, allowedHostnames)
  ) {
    return {
      valid: false,
      provider: 'builtin',
      reason: 'hostname_mismatch',
      error: 'CAPTCHA domain verification failed. Please reload the page and try again.',
    };
  }

  const computedAnswerHash = crypto
    .createHmac('sha256', getCaptchaSigningSecret())
    .update(`${payload.nonce}:${answer}`)
    .digest('hex');

  const ansA = Buffer.from(computedAnswerHash, 'hex');
  const ansB = Buffer.from(payload.answerHash, 'hex');
  if (ansA.length !== ansB.length || !crypto.timingSafeEqual(ansA, ansB)) {
    return {
      valid: false,
      provider: 'builtin',
      reason: 'incorrect',
      error: 'Incorrect CAPTCHA code. Please try the new security challenge.',
    };
  }

  return { valid: true, provider: 'builtin' };
}

async function verifyTurnstileToken(
  token: string,
  secretKey: string,
  clientIp: string,
  expectedHost: string,
  allowedHostnames: string[]
): Promise<CaptchaVerificationResult> {
  const now = Date.now();
  const cleanToken = (token || '').trim();
  if (!cleanToken) {
    return {
      valid: false,
      provider: 'turnstile',
      reason: 'missing',
      error: 'Please complete the CAPTCHA verification check before continuing.',
    };
  }

  const replayKey = `turnstile:${hashTokenForReplayGuard(cleanToken)}`;
  if (isTokenConsumed(replayKey, now)) {
    return {
      valid: false,
      provider: 'turnstile',
      reason: 'reused',
      error: 'CAPTCHA token has already been used. Please complete a fresh verification.',
    };
  }
  markTokenConsumed(replayKey, now);

  try {
    const body = new URLSearchParams({
      secret: secretKey,
      response: cleanToken,
    });
    if (clientIp && clientIp !== 'unknown') {
      body.set('remoteip', clientIp);
    }

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      cache: 'no-store',
    });

    if (!res.ok) {
      return {
        valid: false,
        provider: 'turnstile',
        reason: 'provider_error',
        error: 'CAPTCHA verification service is temporarily unavailable. Please try again.',
      };
    }

    const data = (await res.json()) as {
      success?: boolean;
      hostname?: string;
      'error-codes'?: string[];
    };

    if (!data.success) {
      const codes = data['error-codes'] || [];
      const isExpiredOrDuplicate = codes.includes('timeout-or-duplicate');
      return {
        valid: false,
        provider: 'turnstile',
        reason: isExpiredOrDuplicate ? 'expired' : 'incorrect',
        error: isExpiredOrDuplicate
          ? 'CAPTCHA verification expired or was already used. Please verify again.'
          : 'CAPTCHA verification failed. Please complete the challenge again.',
      };
    }

    if (
      data.hostname &&
      !isHostnamePermitted(data.hostname, expectedHost, allowedHostnames)
    ) {
      return {
        valid: false,
        provider: 'turnstile',
        reason: 'hostname_mismatch',
        error: 'CAPTCHA hostname mismatch detected. Please reload the page and try again.',
      };
    }

    return { valid: true, provider: 'turnstile' };
  } catch {
    // Fail closed — never bypass CAPTCHA on provider/network errors
    return {
      valid: false,
      provider: 'turnstile',
      reason: 'provider_error',
      error: 'Could not reach CAPTCHA verification service. Login is blocked for your security.',
    };
  }
}

async function verifyRecaptchaToken(
  token: string,
  secretKey: string,
  clientIp: string,
  expectedHost: string,
  allowedHostnames: string[]
): Promise<CaptchaVerificationResult> {
  const now = Date.now();
  const cleanToken = (token || '').trim();
  if (!cleanToken) {
    return {
      valid: false,
      provider: 'recaptcha',
      reason: 'missing',
      error: 'Please complete the reCAPTCHA verification before continuing.',
    };
  }

  const replayKey = `recaptcha:${hashTokenForReplayGuard(cleanToken)}`;
  if (isTokenConsumed(replayKey, now)) {
    return {
      valid: false,
      provider: 'recaptcha',
      reason: 'reused',
      error: 'CAPTCHA token was already used. Please verify again.',
    };
  }
  markTokenConsumed(replayKey, now);

  try {
    const body = new URLSearchParams({
      secret: secretKey,
      response: cleanToken,
    });
    if (clientIp && clientIp !== 'unknown') {
      body.set('remoteip', clientIp);
    }

    const res = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      cache: 'no-store',
    });

    if (!res.ok) {
      return {
        valid: false,
        provider: 'recaptcha',
        reason: 'provider_error',
        error: 'CAPTCHA verification service is temporarily unavailable. Please try again.',
      };
    }

    const data = (await res.json()) as {
      success?: boolean;
      hostname?: string;
      'error-codes'?: string[];
    };

    if (!data.success) {
      const codes = data['error-codes'] || [];
      const isExpiredOrDuplicate = codes.includes('timeout-or-duplicate');
      return {
        valid: false,
        provider: 'recaptcha',
        reason: isExpiredOrDuplicate ? 'expired' : 'incorrect',
        error: isExpiredOrDuplicate
          ? 'reCAPTCHA token expired or was already used. Please verify again.'
          : 'reCAPTCHA verification failed. Please complete the challenge again.',
      };
    }

    if (
      data.hostname &&
      !isHostnamePermitted(data.hostname, expectedHost, allowedHostnames)
    ) {
      return {
        valid: false,
        provider: 'recaptcha',
        reason: 'hostname_mismatch',
        error: 'CAPTCHA domain verification failed. Please reload and try again.',
      };
    }

    return { valid: true, provider: 'recaptcha' };
  } catch {
    return {
      valid: false,
      provider: 'recaptcha',
      reason: 'provider_error',
      error: 'Could not reach CAPTCHA verification service. Login is blocked for your security.',
    };
  }
}

/**
 * Verifies a submitted CAPTCHA strictly on the backend using the active provider.
 * Always fails closed if missing, invalid, expired, reused, or unreachable.
 */
export async function verifyCaptchaSubmission(params: {
  submission?: CaptchaSubmission | null;
  expectedAction: CaptchaAction;
  clientIp: string;
  requestHost: string;
}): Promise<CaptchaVerificationResult> {
  const cfg = getCaptchaServerConfig();

  if (!params.submission || !params.submission.token) {
    return {
      valid: false,
      provider: cfg.provider,
      reason: 'missing',
      error: 'Please complete the CAPTCHA verification before continuing.',
    };
  }

  if (cfg.provider === 'turnstile' && cfg.secretKey) {
    return verifyTurnstileToken(
      params.submission.token,
      cfg.secretKey,
      params.clientIp,
      params.requestHost,
      cfg.allowedHostnames
    );
  }

  if (cfg.provider === 'recaptcha' && cfg.secretKey) {
    return verifyRecaptchaToken(
      params.submission.token,
      cfg.secretKey,
      params.clientIp,
      params.requestHost,
      cfg.allowedHostnames
    );
  }

  return verifyBuiltinCaptcha(
    params.submission,
    params.expectedAction,
    params.requestHost,
    cfg.allowedHostnames
  );
}
