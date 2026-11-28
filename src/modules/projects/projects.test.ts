import { describe, expect, it } from 'vitest';
import {
  createProjectSchema,
  sanitizeProjectSlug,
  updateProjectSchema,
} from './schemas';
import { parseInput } from '@/modules/shared/validation';
import { ValidationError } from '@/modules/shared/errors';

describe('modules/projects schemas', () => {
  it('sanitizes project slugs safely', () => {
    expect(sanitizeProjectSlug('  Hospital NEO 2026! ')).toBe('hospital-neo-2026');
    expect(sanitizeProjectSlug('---Clinic_A---')).toBe('clinic-a');
  });

  it('validates and normalizes createProjectSchema', () => {
    const parsed = parseInput(createProjectSchema, {
      name: '  Hospital Support Line  ',
      code: 'neo',
      slug: 'Hospital Support',
      primary_color: '#1D4ED8',
    });

    expect(parsed.name).toBe('Hospital Support Line');
    expect(parsed.code).toBe('NEO');
    expect(parsed.slug).toBe('hospital-support');
    expect(parsed.organization_label).toBe('โรงพยาบาล');
    expect(parsed.notify_on_customer_message).toBe(false);
  });

  it('rejects invalid hex colors and invalid UUIDs on updateProjectSchema', () => {
    expect(() =>
      parseInput(createProjectSchema, {
        name: 'Test',
        code: 'TST',
        slug: 'test',
        primary_color: 'not-a-color',
      })
    ).toThrow(ValidationError);

    expect(() =>
      parseInput(updateProjectSchema, {
        id: 'bad-id',
        name: 'Updated',
      })
    ).toThrow(ValidationError);
  });
});
