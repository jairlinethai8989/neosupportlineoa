import { describe, expect, it } from 'vitest';
import { maskSensitivePatientData } from './pdpaMasker';

describe('maskSensitivePatientData (PDPA Smart Masking)', () => {
  it('masks HN and AN identifiers while preserving last 3 characters', () => {
    const input = 'ผล LAB ไม่เข้า เคส HN 6700154 และ AN:6700200 ที่ห้องตรวจ';
    const result = maskSensitivePatientData(input);
    expect(result).toBe('ผล LAB ไม่เข้า เคส HN: ••••154 และ AN: ••••200 ที่ห้องตรวจ');
  });

  it('handles lowercase and punctuation variants of HN/AN', () => {
    expect(maskSensitivePatientData('hn: 123456 / an-98765432')).toBe(
      'HN: •••456 / AN: •••••432'
    );
  });

  it('masks 13-digit Thai national IDs (plain and hyphenated)', () => {
    expect(maskSensitivePatientData('CID 1-1007-01234-56-7 ตรวจสอบสิทธิ')).toBe(
      'CID 1-••••-•••••-••-7 ตรวจสอบสิทธิ'
    );
    expect(maskSensitivePatientData('เลขบัตร 1100701234567 ไม่พบในระบบ')).toBe(
      'เลขบัตร 1-••••-•••••-••-7 ไม่พบในระบบ'
    );
  });

  it('masks Thai mobile numbers while preserving prefix and last 4 digits', () => {
    expect(maskSensitivePatientData('ติดต่อกลับ 081-234-5678 หรือ 0921112222')).toBe(
      'ติดต่อกลับ 081-•••-5678 หรือ 092-•••-2222'
    );
  });

  it('preserves non-sensitive text and handles null/empty safely', () => {
    expect(maskSensitivePatientData(null)).toBe('');
    expect(maskSensitivePatientData('')).toBe('');
    expect(maskSensitivePatientData('ระบบคิวห้องตรวจ OPD ปกติ #MRM-261124-01')).toBe(
      'ระบบคิวห้องตรวจ OPD ปกติ #MRM-261124-01'
    );
  });
});
