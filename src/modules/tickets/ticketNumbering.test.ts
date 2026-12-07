import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TICKET_NUMBER_CONFIG,
  computePeriodKey,
  computeScopeKey,
  formatTicketNumber,
  hasResetCollisionRisk,
  resolveOrganizationToken,
  sanitizeCodeToken,
  type TicketNumberConfig,
} from './ticketNumbering';

const MS_2026_12_07_BKK = Date.parse('2026-12-07T03:00:00.000Z'); // 2026-12-07 10:00 BKK (BE 2569)
const MS_2027_01_01_BKK = Date.parse('2026-12-31T18:00:00.000Z'); // 2027-01-01 01:00 BKK (BE 2570)

describe('ticketNumbering (Configurable Format & Yearly BE Reset)', () => {
  it('formats Option 1 default (SRS_NANGRONG_IPD_69_3777) and rolls over on Bangkok New Year', () => {
    const ticket2026 = formatTicketNumber(DEFAULT_TICKET_NUMBER_CONFIG, {
      orgCode: 'NANGRONG',
      projectCode: 'IPD',
      seqNumber: 3777,
      nowMs: MS_2026_12_07_BKK,
    });
    expect(ticket2026).toBe('SRS_NANGRONG_IPD_69_3777');

    // New year in Bangkok resets seq to 1 and increments BE year to 70 -> no collision
    const ticket2027 = formatTicketNumber(DEFAULT_TICKET_NUMBER_CONFIG, {
      orgCode: 'NANGRONG',
      projectCode: 'IPD',
      seqNumber: 1,
      nowMs: MS_2027_01_01_BKK,
    });
    expect(ticket2027).toBe('SRS_NANGRONG_IPD_70_0001');

    // Different project (OPD) formats cleanly
    const ticketOpd = formatTicketNumber(DEFAULT_TICKET_NUMBER_CONFIG, {
      orgCode: 'NANGRONG',
      projectCode: 'OPD',
      seqNumber: 1,
      nowMs: MS_2026_12_07_BKK,
    });
    expect(ticketOpd).toBe('SRS_NANGRONG_OPD_69_0001');
  });

  it('supports AD YY, TH_YYMM, YYMM, NONE, custom separator, and sequence overflow past 4 digits', () => {
    const yyConfig: TicketNumberConfig = {
      ...DEFAULT_TICKET_NUMBER_CONFIG,
      date_format: 'YY',
      separator: '-',
    };
    expect(
      formatTicketNumber(yyConfig, {
        orgCode: 'SMH',
        projectCode: 'OPD',
        seqNumber: 12,
        nowMs: MS_2026_12_07_BKK,
      })
    ).toBe('SRS-SMH-OPD-26-0012');

    const thYymmConfig: TicketNumberConfig = {
      ...DEFAULT_TICKET_NUMBER_CONFIG,
      date_format: 'TH_YYMM',
      reset_period: 'monthly',
    };
    expect(
      formatTicketNumber(thYymmConfig, {
        orgCode: 'SMH',
        projectCode: 'IPD',
        seqNumber: 10005, // exceeds 4 digits -> never truncated
        nowMs: MS_2026_12_07_BKK,
      })
    ).toBe('SRS_SMH_IPD_6912_10005');

    const legacyNoDateConfig: TicketNumberConfig = {
      ...DEFAULT_TICKET_NUMBER_CONFIG,
      date_format: 'NONE',
      reset_period: 'never',
    };
    expect(
      formatTicketNumber(legacyNoDateConfig, {
        orgCode: 'NANGRONG',
        projectCode: 'IPD',
        seqNumber: 3776,
        nowMs: MS_2026_12_07_BKK,
      })
    ).toBe('SRS_NANGRONG_IPD_3776');
  });

  it('normalizes legacy ticket_prefix values like SRS_NANGRONG_ without duplicating SRS', () => {
    expect(resolveOrganizationToken({ ticket_prefix: 'SRS_NANGRONG_' })).toBe('NANGRONG');
    expect(resolveOrganizationToken({ abbreviation: 'nangrong', ticket_prefix: 'SRS_OTHER_' })).toBe(
      'NANGRONG'
    );
    expect(sanitizeCodeToken('  smh-01 ', 'ORG')).toBe('SMH01');
  });

  it('computes Bangkok period keys, scope keys, and collision risk warnings accurately', () => {
    expect(computePeriodKey('yearly', MS_2026_12_07_BKK)).toBe('Y2026');
    expect(computePeriodKey('yearly', MS_2027_01_01_BKK)).toBe('Y2027');
    expect(computePeriodKey('monthly', MS_2026_12_07_BKK)).toBe('M202612');
    expect(computePeriodKey('never', MS_2026_12_07_BKK)).toBe('ALL');

    expect(computeScopeKey('per_org_project', 'p1', 'o1')).toBe('org:o1:proj:p1');
    expect(computeScopeKey('per_organization', 'p1', 'o1')).toBe('org:o1');
    expect(computeScopeKey('per_project', 'p1', 'o1')).toBe('proj:p1');

    expect(hasResetCollisionRisk({ reset_period: 'yearly', date_format: 'TH_YY' })).toBe(false);
    expect(hasResetCollisionRisk({ reset_period: 'yearly', date_format: 'NONE' })).toBe(true);
    expect(hasResetCollisionRisk({ reset_period: 'monthly', date_format: 'TH_YY' })).toBe(true);
    expect(hasResetCollisionRisk({ reset_period: 'monthly', date_format: 'TH_YYMM' })).toBe(false);
    expect(hasResetCollisionRisk({ reset_period: 'never', date_format: 'NONE' })).toBe(false);
  });
});
