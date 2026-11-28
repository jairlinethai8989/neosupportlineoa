import { describe, expect, it } from 'vitest';
import {
  signEdgeAuthUserId,
  verifyEdgeAuthUserId,
} from './edgeAuthHeader';

describe('edgeAuthHeader Web Crypto HMAC', () => {
  it('signs and verifies a valid middleware user ID header', async () => {
    const signed = await signEdgeAuthUserId('user-uuid-1234');
    const verified = await verifyEdgeAuthUserId(signed);
    expect(verified).toBe('user-uuid-1234');
  });

  it('rejects tampered user ID headers', async () => {
    const signed = await signEdgeAuthUserId('user-uuid-1234');
    const parts = signed.split('.');
    const tampered = `attacker-id.${parts[1]}.${parts[2]}`;
    expect(await verifyEdgeAuthUserId(tampered)).toBeNull();
  });

  it('rejects expired headers', async () => {
    const signed = await signEdgeAuthUserId('user-uuid-1234');
    const parts = signed.split('.');
    const expired = `${parts[0]}.${Date.now() - 1000}.${parts[2]}`;
    expect(await verifyEdgeAuthUserId(expired)).toBeNull();
  });

  it('rejects empty or malformed headers', async () => {
    expect(await verifyEdgeAuthUserId(null)).toBeNull();
    expect(await verifyEdgeAuthUserId('')).toBeNull();
    expect(await verifyEdgeAuthUserId('malformed')).toBeNull();
  });
});
