import { describe, expect, it } from 'vitest';
import { portalRegistrationOptionsInputSchema } from './schemas';

describe('modules/portal schemas', () => {
  it('accepts omitted, null, or valid UUID projectId', () => {
    expect(portalRegistrationOptionsInputSchema.safeParse({}).success).toBe(true);
    expect(portalRegistrationOptionsInputSchema.safeParse({ projectId: null }).success).toBe(true);
    expect(
      portalRegistrationOptionsInputSchema.safeParse({
        projectId: '11111111-1111-4111-8111-111111111111',
      }).success
    ).toBe(true);
  });

  it('rejects malformed projectId strings', () => {
    expect(
      portalRegistrationOptionsInputSchema.safeParse({ projectId: 'default-env-fallback' }).success
    ).toBe(false);
  });
});
