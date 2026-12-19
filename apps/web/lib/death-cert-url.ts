export const DEATH_CERT_FILENAME_RE = /^dc_[a-zA-Z0-9_-]+\.(pdf|jpg|jpeg|png)$/i;

const LOCAL_DEATH_CERT_URL_RE =
  /^\/uploads\/death-certificates\/dc_[a-zA-Z0-9_-]+\.(pdf|jpg|jpeg|png)$/i;

const SECURE_API_DEATH_CERT_URL_RE =
  /^\/api\/admin\/inquiries\/document\/dc_[a-zA-Z0-9_-]+\.(pdf|jpg|jpeg|png)$/i;

/**
 * Validates that a Death Certificate URL points strictly to an authorized internal
 * upload path (either the secure admin Supabase Storage stream route or a legacy local upload).
 * Rejects external URLs, javascript: schemes, and directory traversal.
 */
export function isSafeDeathCertificateUrl(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\\')) return false;
  return (
    SECURE_API_DEATH_CERT_URL_RE.test(trimmed) ||
    LOCAL_DEATH_CERT_URL_RE.test(trimmed)
  );
}

export function sanitizeDeathCertificateUrl(raw?: string | null): string | null {
  if (!isSafeDeathCertificateUrl(raw)) return null;
  return raw!.trim();
}
