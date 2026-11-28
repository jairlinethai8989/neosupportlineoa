import { createHash } from 'crypto';

const LINE_VERIFY_ENDPOINT = 'https://api.line.me/oauth2/v2.1/verify';
const VERIFY_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes max in-memory cache
const VERIFY_CACHE_MAX_ENTRIES = 500;
const EXPIRY_SAFETY_BUFFER_MS = 30 * 1000;

interface CachedVerification {
  lineUserId: string;
  expiresAt: number;
}

const verifiedTokenCache = new Map<string, CachedVerification>();

export function clearVerifiedLiffTokenCache() {
  verifiedTokenCache.clear();
}

function makeCacheKey(channelId: string, idToken: string): string {
  return createHash('sha256').update(`${channelId}:${idToken}`).digest('hex');
}

function readVerifiedCache(key: string): string | null {
  const entry = verifiedTokenCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    verifiedTokenCache.delete(key);
    return null;
  }
  return entry.lineUserId;
}

function writeVerifiedCache(key: string, lineUserId: string, tokenExpSeconds?: unknown) {
  const now = Date.now();
  let expiresAt = now + VERIFY_CACHE_TTL_MS;

  if (typeof tokenExpSeconds === 'number' && Number.isFinite(tokenExpSeconds)) {
    const tokenExpMs = tokenExpSeconds * 1000 - EXPIRY_SAFETY_BUFFER_MS;
    if (tokenExpMs <= now) {
      return; // Token is already expired or about to expire; do not cache
    }
    expiresAt = Math.min(expiresAt, tokenExpMs);
  }

  if (verifiedTokenCache.size >= VERIFY_CACHE_MAX_ENTRIES) {
    // Evict oldest entry (Map preserves insertion order)
    const oldestKey = verifiedTokenCache.keys().next().value;
    if (oldestKey) verifiedTokenCache.delete(oldestKey);
  }

  verifiedTokenCache.set(key, { lineUserId, expiresAt });
}

export interface VerifiedLiffIdentity {
  lineUserId: string;
  verified: boolean;
}

function extractChannelIdFromLiffId(liffId?: string | null): string | null {
  const trimmed = liffId?.trim();
  if (trimmed && trimmed.includes('-')) {
    const channelId = trimmed.split('-')[0]?.trim();
    if (channelId) return channelId;
  }
  return null;
}

function getLineLoginChannelId(overrideChannelId?: string | null, overrideLiffId?: string | null): string | null {
  if (overrideChannelId?.trim()) return overrideChannelId.trim();
  const fromOverrideLiff = extractChannelIdFromLiffId(overrideLiffId);
  if (fromOverrideLiff) return fromOverrideLiff;

  const explicit = process.env.LINE_LOGIN_CHANNEL_ID?.trim();
  if (explicit) return explicit;

  const fromEnvLiff = extractChannelIdFromLiffId(process.env.NEXT_PUBLIC_LIFF_ID);
  if (fromEnvLiff) return fromEnvLiff;

  return null;
}

function isMockLiffAllowed(): boolean {
  return (
    process.env.NODE_ENV !== 'production' ||
    process.env.NEXT_PUBLIC_ENABLE_LIFF_MOCK === 'true'
  );
}

/**
 * Verifies a LINE LIFF ID token against LINE's OAuth2 verify endpoint.
 * Supports per-project channelId / liffId overrides for Multi-LINE OA portals.
 */
export async function verifyLiffIdentity(input: {
  lineUserId?: string | null;
  idToken?: string | null;
  channelId?: string | null;
  liffId?: string | null;
  sessionLineUserId?: string | null;
}): Promise<VerifiedLiffIdentity> {
  const trimmedToken = input.idToken?.trim();
  const fallbackUserId = input.lineUserId?.trim();
  const trustedSessionUserId = input.sessionLineUserId?.trim();
  const channelId = getLineLoginChannelId(input.channelId, input.liffId);

  // Fast path: trusted HTTP-only HMAC-signed portal session cookie (0ms, no LINE OAuth network hop)
  if (
    trustedSessionUserId &&
    (!fallbackUserId || fallbackUserId === trustedSessionUserId)
  ) {
    return {
      lineUserId: trustedSessionUserId,
      verified: true,
    };
  }

  if (trimmedToken && channelId) {
    const cacheKey = makeCacheKey(channelId, trimmedToken);
    const cachedUserId = readVerifiedCache(cacheKey);
    if (cachedUserId) {
      return {
        lineUserId: cachedUserId,
        verified: true,
      };
    }

    const body = new URLSearchParams({
      id_token: trimmedToken,
      client_id: channelId,
    });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    let response: Response;
    try {
      response = await fetch(LINE_VERIFY_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (fetchErr) {
      if (fetchErr instanceof Error && fetchErr.name === 'AbortError') {
        throw new Error('LINE authentication timed out. Please try again.');
      }
      throw fetchErr;
    } finally {
      clearTimeout(timeoutId);
    }

    if (!response.ok) {
      throw new Error('Unauthorized: Invalid or expired LINE LIFF token');
    }

    const payload = (await response.json()) as { sub?: unknown; exp?: unknown };
    if (typeof payload.sub !== 'string' || !payload.sub.trim()) {
      throw new Error('Unauthorized: LINE token missing subject');
    }

    const verifiedUserId = payload.sub.trim();
    writeVerifiedCache(cacheKey, verifiedUserId, payload.exp);

    return {
      lineUserId: verifiedUserId,
      verified: true,
    };
  }

  if (isMockLiffAllowed() && fallbackUserId) {
    return {
      lineUserId: fallbackUserId,
      verified: false,
    };
  }

  if (!channelId && fallbackUserId) {
    console.warn('LIFF verification skipped: LINE_LOGIN_CHANNEL_ID / NEXT_PUBLIC_LIFF_ID not configured.');
    return {
      lineUserId: fallbackUserId,
      verified: false,
    };
  }

  throw new Error('Unauthorized: LINE LIFF ID token is required');
}
