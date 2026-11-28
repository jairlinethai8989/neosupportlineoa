export const MIDDLEWARE_USER_HEADER = 'x-neo-verified-uid';
const HEADER_TTL_MS = 30_000; // 30 seconds validity for single request hop

function getEdgeSigningSecret(): string {
  return (
    process.env.MIDDLEWARE_AUTH_SECRET?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    'neo-edge-auth-fallback'
  );
}

async function computeHmacHex(message: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuffer = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  const bytes = new Uint8Array(sigBuffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Signs a verified Supabase user ID inside Edge Middleware so downstream
 * Server Components can trust it without making a duplicate auth.getUser() network call.
 */
export async function signEdgeAuthUserId(userId: string): Promise<string> {
  const expMs = Date.now() + HEADER_TTL_MS;
  const payload = `${userId}.${expMs}`;
  const sig = await computeHmacHex(payload, getEdgeSigningSecret());
  return `${payload}.${sig}`;
}

/**
 * Verifies the HMAC-signed user ID forwarded from Edge Middleware.
 * Returns null if missing, tampered, or expired (triggering normal getUser() fallback).
 */
export async function verifyEdgeAuthUserId(headerValue: string | null | undefined): Promise<string | null> {
  if (!headerValue || typeof headerValue !== 'string') return null;
  const parts = headerValue.split('.');
  if (parts.length !== 3) return null;

  const [userId, expStr, providedSig] = parts;
  if (!userId || !expStr || !providedSig) return null;

  const expMs = Number(expStr);
  if (!Number.isFinite(expMs) || Date.now() > expMs) return null;

  try {
    const expectedSig = await computeHmacHex(`${userId}.${expStr}`, getEdgeSigningSecret());
    if (!constantTimeEqualHex(providedSig, expectedSig)) return null;
    return userId;
  } catch {
    return null;
  }
}
