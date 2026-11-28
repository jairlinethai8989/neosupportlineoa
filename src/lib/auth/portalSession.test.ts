import { describe, expect, it } from 'vitest';
import {
  signPortalSessionToken,
  verifyPortalSessionToken,
} from './portalSession';

describe('portalSession HMAC signing', () => {
  it('signs and verifies a valid portal session payload', () => {
    const token = signPortalSessionToken({
      lineUserId: 'U1234567890abcdef',
      customerId: 'cust-1',
      projectId: 'proj-1',
      projectSlug: 'neo',
      displayName: 'Somchai',
      pictureUrl: 'https://example.com/a.jpg',
    });

    const verified = verifyPortalSessionToken(token);
    expect(verified).not.toBeNull();
    expect(verified?.lineUserId).toBe('U1234567890abcdef');
    expect(verified?.customerId).toBe('cust-1');
    expect(verified?.projectSlug).toBe('neo');
    expect(verified?.displayName).toBe('Somchai');
  });

  it('rejects tampered tokens', () => {
    const token = signPortalSessionToken({
      lineUserId: 'U1234567890abcdef',
    });
    const [payload, sig] = token.split('.');
    const tampered = `${payload}x.${sig}`;
    expect(verifyPortalSessionToken(tampered)).toBeNull();
  });

  it('rejects expired tokens', () => {
    const token = signPortalSessionToken({
      lineUserId: 'U1234567890abcdef',
      exp: Math.floor(Date.now() / 1000) - 10,
    });
    expect(verifyPortalSessionToken(token)).toBeNull();
  });

  it('rejects malformed or empty tokens', () => {
    expect(verifyPortalSessionToken(null)).toBeNull();
    expect(verifyPortalSessionToken('')).toBeNull();
    expect(verifyPortalSessionToken('not-a-valid-token')).toBeNull();
  });
});
