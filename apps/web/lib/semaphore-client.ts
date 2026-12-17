/**
 * Server-side Semaphore SMS API v4 Client
 *
 * Centralizes configuration, authentication, timeouts, error sanitization,
 * rate-limit handling, and official Semaphore API v4 endpoint calls.
 *
 * Official Endpoints:
 * - GET  {API_BASE_URL}/account?apikey={API_KEY}
 * - POST {API_BASE_URL}/messages
 * - GET  {API_BASE_URL}/messages/{message_id}?apikey={API_KEY}
 */

const DEFAULT_SEMAPHORE_BASE_URL = 'https://api.semaphore.co/api/v4';
const DEFAULT_TIMEOUT_MS = 15000;

export interface SemaphoreConfig {
  baseUrl: string;
  apiKey: string;
  apiSecret: string;
  senderName: string;
  isConfigured: boolean;
}

export interface SemaphoreAccountResponse {
  account_id: number;
  account_name: string;
  status: string;
  credit_balance: number;
}

export interface SemaphoreBalanceResult {
  success: boolean;
  configured: boolean;
  creditBalance: number | null;
  accountName?: string | null;
  accountStatus?: string | null;
  accountId?: number | null;
  senderName?: string;
  activeSenderNames?: string[];
  senderNameWarning?: string;
  retrievedAt?: string;
  httpStatus?: number;
  rateLimited?: boolean;
  error?: string;
}

export interface SemaphoreMessageItem {
  message_id?: number | string;
  user_id?: number;
  user?: string;
  account_id?: number;
  account?: string;
  recipient?: string;
  message?: string;
  sender_name?: string;
  network?: string;
  status?: string;
  type?: string;
  source?: string;
  created_at?: string;
  updated_at?: string;
}

export interface SemaphoreSenderNameItem {
  name: string;
  status: string;
  created?: string;
}

const SENDER_CACHE_TTL_MS = 15 * 60 * 1000;
// Semaphore's GET /account endpoint enforces a strict rate limit (~2 req/min).
// Cache verified balances for 90s on normal reads, enforce a 35s minimum cooldown
// between live refreshes, and coalesce concurrent requests so Strict Mode or rapid
// UI loads never trigger HTTP 429 bursts.
const BALANCE_CACHE_TTL_MS = 90 * 1000;
const BALANCE_MIN_REFRESH_COOLDOWN_MS = 35 * 1000;

interface GlobalSemaphoreCache {
  cachedSenderNames: { fetchedAt: number; items: SemaphoreSenderNameItem[] } | null;
  cachedAccountBalance: { fetchedAt: number; result: SemaphoreBalanceResult } | null;
  balanceInFlight: Promise<SemaphoreBalanceResult> | null;
  senderNamesInFlight: Promise<{
    success: boolean;
    configured: boolean;
    senderNames: SemaphoreSenderNameItem[];
    activeSenderNames: string[];
    error?: string;
  }> | null;
}

const globalForSemaphore = globalThis as unknown as {
  __eternalRestSemaphoreCache?: GlobalSemaphoreCache;
};

const semCache: GlobalSemaphoreCache =
  globalForSemaphore.__eternalRestSemaphoreCache ?? {
    cachedSenderNames: null,
    cachedAccountBalance: null,
    balanceInFlight: null,
    senderNamesInFlight: null,
  };

globalForSemaphore.__eternalRestSemaphoreCache = semCache;

export function invalidateSemaphoreBalanceCache() {
  semCache.cachedAccountBalance = null;
}

/**
 * Detects whether a Semaphore gateway error message indicates insufficient credits/balance.
 */
export function isInsufficientCreditError(errorText?: string | null): boolean {
  if (!errorText) return false;
  const lower = errorText.toLowerCase();
  return (
    lower.includes('insufficient') ||
    lower.includes('not enough credit') ||
    lower.includes('no credit') ||
    lower.includes('low balance') ||
    lower.includes('out of credit') ||
    lower.includes('credit balance is 0') ||
    (lower.includes('credit') && (lower.includes('zero') || lower.includes('depleted') || lower.includes('exhaust')))
  );
}

function cleanEnvValue(val?: string | null): string {
  if (!val) return '';
  return val.trim().replace(/^["']|["']$/g, '');
}

/**
 * Loads Semaphore API configuration strictly from server environment variables.
 * Never embeds hardcoded API keys in source files.
 */
export function getSemaphoreConfig(): SemaphoreConfig {
  const rawBase = cleanEnvValue(process.env.API_BASE_URL) || DEFAULT_SEMAPHORE_BASE_URL;
  const baseUrl = rawBase.replace(/\/+$/, '');
  const apiKey =
    cleanEnvValue(process.env.API_KEY) ||
    cleanEnvValue(process.env.SEMAPHORE_API_KEY) ||
    cleanEnvValue(process.env.SEMAPHORE);
  const apiSecret = cleanEnvValue(process.env.API_SECRET);
  const senderName = cleanEnvValue(process.env.SEMAPHORE_SENDER_NAME) || 'EternalRest';

  const lower = apiKey.toLowerCase();
  const isPlaceholder =
    !apiKey ||
    lower === 'your_semaphore_api_key_here' ||
    lower === 'your_new_semaphore_api_key' ||
    lower === 'your_api_key_here';

  return {
    baseUrl,
    apiKey,
    apiSecret,
    senderName,
    isConfigured: !isPlaceholder,
  };
}

/**
 * Ensures private API credentials are never leaked in error messages or logs.
 */
function sanitizeErrorText(text: string, apiKey: string): string {
  if (!text) return 'Unknown gateway error.';
  let safe = text;
  if (apiKey) {
    safe = safe.split(apiKey).join('[REDACTED]');
  }
  return safe.replace(/apikey=[^&\s]+/gi, 'apikey=[REDACTED]');
}

const VALID_SEMAPHORE_STATUSES = new Set([
  'Pending',
  'Queued',
  'Sent',
  'Delivered',
  'Failed',
  'Refunded',
]);

function normalizeStatusStrict(raw?: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
  return VALID_SEMAPHORE_STATUSES.has(normalized) ? normalized : null;
}

function extractRawErrorMessage(data: any): string {
  if (typeof data === 'string') {
    const trimmed = data.trim();
    // Avoid dumping full HTML error pages
    if (trimmed && !trimmed.startsWith('<!') && !trimmed.startsWith('<html')) {
      return trimmed.slice(0, 300);
    }
    return '';
  }
  if (Array.isArray(data?.message)) {
    return data.message.join(', ');
  }
  if (typeof data?.message === 'string') {
    return data.message;
  }
  if (typeof data?.error === 'string') {
    return data.error;
  }
  if (data && typeof data === 'object') {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(data)) {
      if (Array.isArray(v) && v.length > 0) {
        parts.push(`${k}: ${v.join(', ')}`);
      } else if (typeof v === 'string' && v.trim()) {
        parts.push(`${k}: ${v.trim()}`);
      }
    }
    if (parts.length > 0) return parts.join('; ');
  }
  return '';
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      cache: 'no-store',
    });
  } finally {
    clearTimeout(timer);
  }
}

function parseGatewayError(status: number, data: any, apiKey: string): string {
  if (status === 401 || status === 403) {
    return 'Semaphore API authentication failed. Please verify API_KEY / SEMAPHORE_API_KEY in environment variables.';
  }
  if (status === 429) {
    return 'Semaphore API rate limit reached. Please wait a moment and try again.';
  }

  const detail = extractRawErrorMessage(data);

  if (status >= 500) {
    const suffix = detail ? ` (${detail})` : '';
    return `Semaphore SMS gateway returned HTTP ${status}${suffix}. Please verify your approved Sender Name (SEMAPHORE_SENDER_NAME) is Active on semaphore.co or try again shortly.`;
  }

  const rawMsg = detail || `Semaphore rejected the SMS request (HTTP ${status}).`;
  return sanitizeErrorText(rawMsg, apiKey);
}

/**
 * GET /account/sendernames — Retrieves registered sender names and their approval status.
 * Cached briefly in memory to avoid unnecessary extra calls on every dispatch.
 */
export async function fetchSemaphoreSenderNames(forceRefresh: boolean = false): Promise<{
  success: boolean;
  configured: boolean;
  senderNames: SemaphoreSenderNameItem[];
  activeSenderNames: string[];
  error?: string;
}> {
  const cfg = getSemaphoreConfig();
  if (!cfg.isConfigured) {
    return {
      success: false,
      configured: false,
      senderNames: [],
      activeSenderNames: [],
      error: 'API_KEY / SEMAPHORE_API_KEY is not configured.',
    };
  }

  if (
    !forceRefresh &&
    semCache.cachedSenderNames &&
    Date.now() - semCache.cachedSenderNames.fetchedAt < SENDER_CACHE_TTL_MS
  ) {
    const active = semCache.cachedSenderNames.items
      .filter((s) => (s.status || '').toLowerCase() === 'active')
      .map((s) => s.name);
    return {
      success: true,
      configured: true,
      senderNames: semCache.cachedSenderNames.items,
      activeSenderNames: active,
    };
  }

  if (semCache.senderNamesInFlight) {
    return semCache.senderNamesInFlight;
  }

  const runFetch = async () => {
    try {
      const url = `${cfg.baseUrl}/account/sendernames?apikey=${encodeURIComponent(cfg.apiKey)}`;
      const res = await fetchWithTimeout(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      const rawText = await res.text();
      let parsed: any;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }

      if (!res.ok || !Array.isArray(parsed)) {
        return {
          success: false,
          configured: true,
          senderNames: [] as SemaphoreSenderNameItem[],
          activeSenderNames: [] as string[],
          error: parseGatewayError(res.status, parsed, cfg.apiKey),
        };
      }

      const items: SemaphoreSenderNameItem[] = parsed
        .filter((item) => item && typeof item.name === 'string')
        .map((item) => ({
          name: String(item.name).trim(),
          status: String(item.status || '').trim(),
          created: item.created ? String(item.created) : undefined,
        }));

      semCache.cachedSenderNames = { fetchedAt: Date.now(), items };
      const activeSenderNames = items
        .filter((s) => s.status.toLowerCase() === 'active')
        .map((s) => s.name);

      return {
        success: true,
        configured: true,
        senderNames: items,
        activeSenderNames,
      };
    } catch (err: any) {
      return {
        success: false,
        configured: true,
        senderNames: [] as SemaphoreSenderNameItem[],
        activeSenderNames: [] as string[],
        error: sanitizeErrorText(err?.message || 'Could not fetch Semaphore sender names.', cfg.apiKey),
      };
    }
  };

  semCache.senderNamesInFlight = runFetch().finally(() => {
    semCache.senderNamesInFlight = null;
  });
  return semCache.senderNamesInFlight;
}

/**
 * GET /account — Verifies connectivity and retrieves account status, credit balance, and active sender names.
 */
export async function fetchSemaphoreAccount(options?: {
  includeSenderNames?: boolean;
}): Promise<{
  success: boolean;
  configured: boolean;
  httpStatus?: number;
  senderName?: string;
  activeSenderNames?: string[];
  senderNameWarning?: string;
  account?: SemaphoreAccountResponse;
  error?: string;
}> {
  const cfg = getSemaphoreConfig();
  if (!cfg.isConfigured) {
    return {
      success: false,
      configured: false,
      error: 'API_KEY / SEMAPHORE_API_KEY is not configured in server environment variables.',
    };
  }

  try {
    const url = `${cfg.baseUrl}/account?apikey=${encodeURIComponent(cfg.apiKey)}`;
    // Avoid firing /account and /account/sendernames simultaneously (which burns Semaphore's strict account rate limit)
    const res = await fetchWithTimeout(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    const rawText = await res.text();
    let parsed: any;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = rawText;
    }

    if (!res.ok) {
      return {
        success: false,
        configured: true,
        httpStatus: res.status,
        error: parseGatewayError(res.status, parsed, cfg.apiKey),
      };
    }

    const rawBalance = parsed?.credit_balance;
    const numericBalance =
      typeof rawBalance === 'number'
        ? rawBalance
        : typeof rawBalance === 'string' && rawBalance.trim() !== ''
          ? Number(rawBalance)
          : NaN;

    if (!parsed || typeof parsed !== 'object' || !Number.isFinite(numericBalance)) {
      return {
        success: false,
        configured: true,
        httpStatus: res.status,
        error: 'Semaphore returned an unexpected account response without a valid credit_balance field.',
      };
    }

    const normalizedAccount: SemaphoreAccountResponse = {
      account_id: Number(parsed.account_id) || 0,
      account_name: String(parsed.account_name || ''),
      status: String(parsed.status || 'Active'),
      credit_balance: numericBalance,
    };

    // Reuse cached sender names without burning another /account* rate-limit hit;
    // only query /account/sendernames when explicitly requested and not cached.
    let activeSenderNames: string[] = [];
    if (semCache.cachedSenderNames) {
      activeSenderNames = semCache.cachedSenderNames.items
        .filter((s) => (s.status || '').toLowerCase() === 'active')
        .map((s) => s.name);
    } else if (options?.includeSenderNames) {
      const sendersRes = await fetchSemaphoreSenderNames().catch(() => ({
        activeSenderNames: [] as string[],
      }));
      activeSenderNames = sendersRes.activeSenderNames || [];
    }

    let senderNameWarning: string | undefined;
    if (
      activeSenderNames.length > 0 &&
      !activeSenderNames.some((s) => s.toLowerCase() === cfg.senderName.toLowerCase())
    ) {
      senderNameWarning = `Configured sender name "${cfg.senderName}" is not listed as Active on Semaphore. Active sender name(s): ${activeSenderNames.join(', ')}.`;
    }

    return {
      success: true,
      configured: true,
      httpStatus: res.status,
      senderName: cfg.senderName,
      activeSenderNames,
      senderNameWarning,
      account: normalizedAccount,
    };
  } catch (err: any) {
    const isTimeout = err?.name === 'AbortError';
    return {
      success: false,
      configured: true,
      error: isTimeout
        ? 'Connection to Semaphore API timed out after 15 seconds.'
        : sanitizeErrorText(err?.message || 'Network error reaching Semaphore API.', cfg.apiKey),
    };
  }
}

/**
 * Retrieves the live Semaphore credit balance from GET /account.
 * Coalesces concurrent calls and respects Semaphore's strict /account rate limit
 * so normal page loads and Strict Mode remounts never trip HTTP 429.
 * Never fabricates a balance if no verified live balance has been retrieved.
 */
export async function fetchSemaphoreCreditBalance(options?: {
  forceRefresh?: boolean;
}): Promise<SemaphoreBalanceResult> {
  const forceRefresh = Boolean(options?.forceRefresh);
  const now = Date.now();

  if (semCache.cachedAccountBalance) {
    const ageMs = now - semCache.cachedAccountBalance.fetchedAt;
    // Serve cached live balance within 90s for normal reads, or within 35s cooldown on rapid manual clicks
    const effectiveTtl = forceRefresh ? BALANCE_MIN_REFRESH_COOLDOWN_MS : BALANCE_CACHE_TTL_MS;
    if (ageMs < effectiveTtl) {
      return semCache.cachedAccountBalance.result;
    }
  }

  if (semCache.balanceInFlight) {
    return semCache.balanceInFlight;
  }

  const runFetch = async (): Promise<SemaphoreBalanceResult> => {
    const res = await fetchSemaphoreAccount({ includeSenderNames: false });
    if (!res.success || !res.account || !Number.isFinite(res.account.credit_balance)) {
      // On HTTP 429 rate limit, preserve the last verified live balance (if any) instead of wiping it
      if (res.httpStatus === 429 && semCache.cachedAccountBalance) {
        return {
          ...semCache.cachedAccountBalance.result,
          rateLimited: true,
        };
      }
      // Clear cache on auth / real credential errors so invalid keys never show stale data
      if (res.httpStatus === 401 || res.httpStatus === 403 || !res.configured) {
        semCache.cachedAccountBalance = null;
      }
      return {
        success: false,
        configured: res.configured,
        creditBalance: null,
        httpStatus: res.httpStatus,
        rateLimited: res.httpStatus === 429,
        error: res.error || 'Unable to retrieve credit balance from Semaphore.',
      };
    }

    const result: SemaphoreBalanceResult = {
      success: true,
      configured: true,
      creditBalance: res.account.credit_balance,
      accountName: res.account.account_name || null,
      accountStatus: res.account.status || null,
      accountId: res.account.account_id || null,
      senderName: res.senderName,
      activeSenderNames: res.activeSenderNames || [],
      senderNameWarning: res.senderNameWarning,
      retrievedAt: new Date().toISOString(),
      httpStatus: res.httpStatus,
      rateLimited: false,
    };

    semCache.cachedAccountBalance = { fetchedAt: Date.now(), result };
    return result;
  };

  semCache.balanceInFlight = runFetch().finally(() => {
    semCache.balanceInFlight = null;
  });
  return semCache.balanceInFlight;
}

async function dispatchSingleSemaphorePost(
  cfg: SemaphoreConfig,
  number: string,
  message: string,
  senderName: string
): Promise<{
  ok: boolean;
  httpStatus: number;
  parsed: any;
}> {
  const formBody = new URLSearchParams();
  formBody.set('apikey', cfg.apiKey);
  formBody.set('number', number);
  formBody.set('message', message);
  if (senderName) {
    formBody.set('sendername', senderName);
  }

  const res = await fetchWithTimeout(`${cfg.baseUrl}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: formBody.toString(),
  });

  const rawText = await res.text();
  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = rawText;
  }

  return { ok: res.ok, httpStatus: res.status, parsed };
}

/**
 * POST /messages — Sends a single SMS message via Semaphore API v4.
 *
 * Includes resilient sender-name recovery: if a stale or unapproved sender name
 * (such as default "SEMAPHORE") is rejected, checks the account's Active sender
 * names via /account/sendernames and retries once with an Active sender name.
 * Never reports Failed or Refunded provider responses as success.
 */
export async function sendSemaphoreMessage(params: {
  number: string;
  message: string;
  senderName?: string;
}): Promise<{
  success: boolean;
  configured: boolean;
  httpStatus?: number;
  messageId?: string | null;
  status?: string;
  senderName?: string;
  network?: string | null;
  providerRecipient?: string | null;
  raw?: SemaphoreMessageItem[];
  error?: string;
}> {
  const cfg = getSemaphoreConfig();
  if (!cfg.isConfigured) {
    return {
      success: false,
      configured: false,
      senderName: cfg.senderName,
      error: 'API_KEY / SEMAPHORE_API_KEY is not configured in server environment variables.',
    };
  }

  let chosenSender = cleanEnvValue(params.senderName) || cfg.senderName;

  try {
    let attempt = await dispatchSingleSemaphorePost(cfg, params.number, params.message, chosenSender);

    // Semaphore returns HTTP 200 with a JSON object (non-array) for validation errors like invalid sendername,
    // or HTTP 400/422/500 for gateway rejections. If the request did not return an accepted message array,
    // verify whether sender name is unapproved and retry once with an Active sender name.
    const isRejectedOrNonArray = !attempt.ok || !Array.isArray(attempt.parsed);
    const rawDetailLower = extractRawErrorMessage(attempt.parsed).toLowerCase();
    const shouldCheckSenderFallback =
      isRejectedOrNonArray &&
      (attempt.httpStatus === 400 ||
        attempt.httpStatus === 422 ||
        attempt.httpStatus >= 500 ||
        rawDetailLower.includes('sender'));

    if (shouldCheckSenderFallback) {
      const sendersRes = await fetchSemaphoreSenderNames(true).catch(() => null);
      const activeNames = sendersRes?.activeSenderNames || [];
      const exactActiveMatch = activeNames.find(
        (name) => name.toLowerCase() === chosenSender.toLowerCase()
      );
      if (activeNames.length > 0 && !exactActiveMatch) {
        const fallbackSender = activeNames[0]!;
        console.warn(
          `[Semaphore SMS] Sender name "${chosenSender}" rejected (HTTP ${attempt.httpStatus}). Retrying with active sender name "${fallbackSender}".`
        );
        chosenSender = fallbackSender;
        attempt = await dispatchSingleSemaphorePost(cfg, params.number, params.message, chosenSender);
      }
    }

    if (attempt.ok && Array.isArray(attempt.parsed)) {
      if (attempt.parsed.length === 0) {
        return {
          success: false,
          configured: true,
          httpStatus: attempt.httpStatus,
          senderName: chosenSender,
          error: `Semaphore did not accept the recipient number (${params.number}). Verify it is an active 11-digit Philippine mobile number.`,
        };
      }

      const first = attempt.parsed[0] as SemaphoreMessageItem | null | undefined;
      if (!first || typeof first !== 'object') {
        return {
          success: false,
          configured: true,
          httpStatus: attempt.httpStatus,
          senderName: chosenSender,
          raw: attempt.parsed,
          error: 'Semaphore returned a malformed response entry without message details.',
        };
      }

      const rawId = first.message_id;
      const messageId =
        rawId !== undefined && rawId !== null && String(rawId).trim().length > 0
          ? String(rawId).trim()
          : null;
      const normalizedStatus = normalizeStatusStrict(first.status);
      const finalSender = first.sender_name || chosenSender;

      // Never treat a malformed HTTP 200 payload missing message_id or recognized status as success
      if (!messageId || !normalizedStatus) {
        return {
          success: false,
          configured: true,
          httpStatus: attempt.httpStatus,
          messageId,
          senderName: finalSender,
          raw: attempt.parsed,
          error:
            extractRawErrorMessage(first) ||
            'Semaphore returned an incomplete response missing a valid message ID or delivery status.',
        };
      }

      // Never report carrier-rejected / refunded messages as success
      if (normalizedStatus === 'Failed' || normalizedStatus === 'Refunded') {
        return {
          success: false,
          configured: true,
          httpStatus: attempt.httpStatus,
          messageId,
          status: normalizedStatus,
          senderName: finalSender,
          network: first.network || null,
          providerRecipient: first.recipient || null,
          raw: attempt.parsed,
          error:
            normalizedStatus === 'Refunded'
              ? 'Carrier could not deliver the SMS and Semaphore refunded the credit. Verify the recipient number is active.'
              : 'Semaphore marked this SMS as Failed immediately upon submission.',
        };
      }

      invalidateSemaphoreBalanceCache();
      return {
        success: true,
        configured: true,
        httpStatus: attempt.httpStatus,
        messageId,
        status: normalizedStatus,
        senderName: finalSender,
        network: first.network || null,
        providerRecipient: first.recipient || null,
        raw: attempt.parsed,
      };
    }

    const parsedErr = parseGatewayError(attempt.httpStatus, attempt.parsed, cfg.apiKey);
    if (isInsufficientCreditError(parsedErr)) {
      invalidateSemaphoreBalanceCache();
    }

    return {
      success: false,
      configured: true,
      httpStatus: attempt.httpStatus,
      senderName: chosenSender,
      error: parsedErr,
    };
  } catch (err: any) {
    const isTimeout = err?.name === 'AbortError';
    return {
      success: false,
      configured: true,
      senderName: chosenSender,
      error: isTimeout
        ? 'SMS request timed out while contacting Semaphore gateway.'
        : sanitizeErrorText(err?.message || 'Network error sending SMS via Semaphore.', cfg.apiKey),
    };
  }
}

/**
 * GET /messages/{id} — Retrieves real-time delivery status for a previously sent message.
 */
export async function fetchSemaphoreMessageStatus(messageId: string): Promise<{
  success: boolean;
  configured: boolean;
  status?: string;
  item?: SemaphoreMessageItem;
  error?: string;
}> {
  const cfg = getSemaphoreConfig();
  if (!cfg.isConfigured) {
    return {
      success: false,
      configured: false,
      error: 'API_KEY / SEMAPHORE_API_KEY is not configured.',
    };
  }

  const cleanId = messageId.trim();
  if (!cleanId) {
    return { success: false, configured: true, error: 'Message ID is required.' };
  }

  try {
    const url = `${cfg.baseUrl}/messages/${encodeURIComponent(cleanId)}?apikey=${encodeURIComponent(cfg.apiKey)}`;
    const res = await fetchWithTimeout(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    const rawText = await res.text();
    let parsed: any;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = rawText;
    }

    if (!res.ok) {
      return {
        success: false,
        configured: true,
        error: parseGatewayError(res.status, parsed, cfg.apiKey),
      };
    }

    const item: SemaphoreMessageItem | undefined = Array.isArray(parsed) ? parsed[0] : parsed;
    if (!item || typeof item !== 'object') {
      return { success: false, configured: true, error: 'Message record not found on Semaphore.' };
    }

    const normalizedStatus = normalizeStatusStrict(item.status);
    if (!normalizedStatus) {
      return {
        success: false,
        configured: true,
        error: 'Semaphore returned an unrecognized delivery status payload.',
      };
    }

    return {
      success: true,
      configured: true,
      status: normalizedStatus,
      item,
    };
  } catch (err: any) {
    const isTimeout = err?.name === 'AbortError';
    return {
      success: false,
      configured: true,
      error: isTimeout
        ? 'Timed out while checking message status on Semaphore.'
        : sanitizeErrorText(err?.message || 'Failed to check message status.', cfg.apiKey),
    };
  }
}
