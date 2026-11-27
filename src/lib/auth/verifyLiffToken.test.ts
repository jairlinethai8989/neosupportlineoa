import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearVerifiedLiffTokenCache, verifyLiffIdentity } from './verifyLiffToken';

describe('verifyLiffIdentity', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    clearVerifiedLiffTokenCache();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('verifies a valid LINE LIFF idToken via LINE OAuth2 verify endpoint', async () => {
    process.env.NEXT_PUBLIC_LIFF_ID = '2001234567-AbCdEfGh';
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ sub: 'U_VERIFIED_123' }),
    } as Response);

    const result = await verifyLiffIdentity({
      lineUserId: 'U_IGNORED_CLIENT_VALUE',
      idToken: 'valid.jwt.token',
    });

    expect(result).toEqual({ lineUserId: 'U_VERIFIED_123', verified: true });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('caches verified LINE LIFF idToken in memory to avoid repeated LINE verify network round-trips', async () => {
    process.env.NEXT_PUBLIC_LIFF_ID = '2001234567-AbCdEfGh';
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ sub: 'U_CACHED_USER', exp: futureExp }),
    } as Response);

    const first = await verifyLiffIdentity({ idToken: 'cached.jwt.token' });
    const second = await verifyLiffIdentity({ idToken: 'cached.jwt.token' });

    expect(first).toEqual({ lineUserId: 'U_CACHED_USER', verified: true });
    expect(second).toEqual({ lineUserId: 'U_CACHED_USER', verified: true });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('isolates cached verification entries per channelId (multi-LINE OA safety)', async () => {
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ sub: 'U_MULTI_OA', exp: futureExp }),
    } as Response);

    await verifyLiffIdentity({ idToken: 'shared.token', liffId: '2001111111-ProjA' });
    await verifyLiffIdentity({ idToken: 'shared.token', liffId: '2002222222-ProjB' });

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not cache tokens that are about to expire', async () => {
    process.env.NEXT_PUBLIC_LIFF_ID = '2001234567-AbCdEfGh';
    const nearlyExpired = Math.floor(Date.now() / 1000) + 10; // within 30s safety buffer
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ sub: 'U_SHORT_LIVED', exp: nearlyExpired }),
    } as Response);

    await verifyLiffIdentity({ idToken: 'expiring.jwt.token' });
    await verifyLiffIdentity({ idToken: 'expiring.jwt.token' });

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('rejects when LINE OAuth2 verify endpoint returns non-OK', async () => {
    process.env.NEXT_PUBLIC_LIFF_ID = '2001234567-AbCdEfGh';
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
    } as Response);

    await expect(
      verifyLiffIdentity({ lineUserId: 'U_TEST', idToken: 'bad.token' })
    ).rejects.toThrow('Invalid or expired LINE LIFF token');
  });

  it('allows fallback lineUserId when mock mode is enabled and idToken is omitted', async () => {
    process.env.NEXT_PUBLIC_LIFF_ID = '2001234567-AbCdEfGh';
    process.env.NEXT_PUBLIC_ENABLE_LIFF_MOCK = 'true';

    const result = await verifyLiffIdentity({
      lineUserId: 'U_MOCK_USER',
      idToken: null,
    });

    expect(result).toEqual({ lineUserId: 'U_MOCK_USER', verified: false });
  });

  it('uses per-project liffId channel ID instead of env default when verifying multi-OA token', async () => {
    process.env.NEXT_PUBLIC_LIFF_ID = '2001234567-DefaultLiff';
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ sub: 'U_PROJECT_TWO' }),
    } as Response);

    const result = await verifyLiffIdentity({
      lineUserId: 'U_IGNORED',
      idToken: 'project2.jwt.token',
      liffId: '2009998888-ProjectTwo',
    });

    expect(result).toEqual({ lineUserId: 'U_PROJECT_TWO', verified: true });
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api.line.me/oauth2/v2.1/verify',
      expect.objectContaining({
        method: 'POST',
        body: 'id_token=project2.jwt.token&client_id=2009998888',
      })
    );
  });
});
