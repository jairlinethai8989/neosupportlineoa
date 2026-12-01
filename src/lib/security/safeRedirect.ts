/**
 * Sanitize a post-login redirect target so it can only navigate to
 * a safe internal relative path on this application (prevents Open Redirect).
 *
 * Rules (ISO/IEC 27001 IP-MS-15 5.3 / 5.4.1):
 * - Must start with a single '/'
 * - Must not start with '//' (protocol-relative URL) or '/\'
 * - Must not contain backslashes, control characters, or scheme prefixes
 */
export function sanitizeRedirectPath(raw: string | null | undefined, fallback = '/'): string {
  if (!raw || typeof raw !== 'string') return fallback;

  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  if (/[\r\n\t\0\\]/.test(trimmed)) return fallback;

  try {
    const base = 'https://neo.internal';
    const resolved = new URL(trimmed, base);
    if (resolved.origin !== base) return fallback;
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return fallback;
  }
}
