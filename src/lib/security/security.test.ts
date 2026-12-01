import { describe, expect, it, vi } from 'vitest';
import { sanitizeRedirectPath } from './safeRedirect';

vi.mock('server-only', () => ({}));

import { PublicApiError, safeApiErrorResponse } from './apiError';

describe('sanitizeRedirectPath (Open Redirect Prevention)', () => {
  it('allows valid internal relative paths with query and hash', () => {
    expect(sanitizeRedirectPath('/tickets')).toBe('/tickets');
    expect(sanitizeRedirectPath('/inbox?project=abc#bottom')).toBe('/inbox?project=abc#bottom');
    expect(sanitizeRedirectPath('/')).toBe('/');
  });

  it('rejects external URLs, protocol-relative URLs, and javascript schemes', () => {
    expect(sanitizeRedirectPath('https://evil.example/phish')).toBe('/');
    expect(sanitizeRedirectPath('http://evil.example')).toBe('/');
    expect(sanitizeRedirectPath('//evil.example/login')).toBe('/');
    expect(sanitizeRedirectPath('/\\evil.example')).toBe('/');
    expect(sanitizeRedirectPath('javascript:alert(1)')).toBe('/');
    expect(sanitizeRedirectPath('/tickets\r\nSet-Cookie: evil=1')).toBe('/');
  });

  it('returns custom fallback for empty or invalid input', () => {
    expect(sanitizeRedirectPath(null, '/inbox')).toBe('/inbox');
    expect(sanitizeRedirectPath('', '/inbox')).toBe('/inbox');
    expect(sanitizeRedirectPath('   ', '/inbox')).toBe('/inbox');
  });
});

describe('safeApiErrorResponse (Error Leakage Prevention)', () => {
  it('masks internal error messages and logs server-side', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = safeApiErrorResponse(
      new Error('relation "secret_table" violates constraint fk_internal_123'),
      'ไม่สามารถดำเนินการได้',
      500,
      'TestRoute',
    );
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: 'ไม่สามารถดำเนินการได้' });
    expect(JSON.stringify(body)).not.toContain('secret_table');
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it('preserves explicit PublicApiError message and status', async () => {
    const res = safeApiErrorResponse(new PublicApiError('กรุณาระบุชื่อโปรเจ็กต์', 400));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({ error: 'กรุณาระบุชื่อโปรเจ็กต์' });
  });
});
