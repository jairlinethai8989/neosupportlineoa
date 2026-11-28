import { createHmac, timingSafeEqual } from 'crypto';
import { cookies } from 'next/headers';

export const PORTAL_SESSION_COOKIE_NAME = 'neo_portal_session';
export const PORTAL_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

export interface PortalSessionPayload {
  lineUserId: string;
  customerId?: string | null;
  projectId?: string | null;
  projectSlug?: string | null;
  displayName?: string | null;
  pictureUrl?: string | null;
  exp: number; // epoch seconds
}

function getSigningSecret(): string {
  const secret =
    process.env.PORTAL_SESSION_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.LINE_CHANNEL_SECRET?.trim();

  if (secret) return secret;
  if (process.env.NODE_ENV !== 'production') {
    return 'neo-portal-dev-session-secret-only';
  }
  throw new Error('PORTAL_SESSION_SECRET or SUPABASE_SERVICE_ROLE_KEY is required to sign portal sessions');
}

function toBase64Url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function fromBase64Url(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64').toString('utf8');
}

export function signPortalSessionToken(
  payload: Omit<PortalSessionPayload, 'exp'> & { exp?: number }
): string {
  const fullPayload: PortalSessionPayload = {
    lineUserId: payload.lineUserId,
    customerId: payload.customerId ?? null,
    projectId: payload.projectId ?? null,
    projectSlug: payload.projectSlug ?? null,
    displayName: payload.displayName ?? null,
    pictureUrl: payload.pictureUrl ?? null,
    exp: payload.exp ?? Math.floor(Date.now() / 1000) + PORTAL_SESSION_TTL_SECONDS,
  };

  const encoded = toBase64Url(JSON.stringify(fullPayload));
  const sig = createHmac('sha256', getSigningSecret()).update(encoded).digest();
  return `${encoded}.${toBase64Url(sig)}`;
}

export function verifyPortalSessionToken(token: string | null | undefined): PortalSessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  try {
    const expectedSig = toBase64Url(
      createHmac('sha256', getSigningSecret()).update(encoded).digest()
    );
    const providedBuf = Buffer.from(providedSig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
      return null;
    }

    const parsed = JSON.parse(fromBase64Url(encoded)) as Partial<PortalSessionPayload>;
    if (!parsed || typeof parsed.lineUserId !== 'string' || !parsed.lineUserId.trim()) {
      return null;
    }
    if (typeof parsed.exp !== 'number' || parsed.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }

    return {
      lineUserId: parsed.lineUserId.trim(),
      customerId: typeof parsed.customerId === 'string' ? parsed.customerId : null,
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId : null,
      projectSlug: typeof parsed.projectSlug === 'string' ? parsed.projectSlug : null,
      displayName: typeof parsed.displayName === 'string' ? parsed.displayName : null,
      pictureUrl: typeof parsed.pictureUrl === 'string' ? parsed.pictureUrl : null,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function buildPortalSessionCookieOptions(maxAge = PORTAL_SESSION_TTL_SECONDS) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  };
}

export async function readPortalSessionFromCookies(): Promise<PortalSessionPayload | null> {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(PORTAL_SESSION_COOKIE_NAME)?.value;
    return verifyPortalSessionToken(raw);
  } catch {
    return null;
  }
}

export async function writePortalSessionCookie(
  payload: Omit<PortalSessionPayload, 'exp'>
): Promise<void> {
  try {
    const token = signPortalSessionToken(payload);
    const cookieStore = await cookies();
    cookieStore.set(PORTAL_SESSION_COOKIE_NAME, token, buildPortalSessionCookieOptions());
  } catch {
    // Ignore when called outside mutable cookie context (e.g. Server Component render)
  }
}
