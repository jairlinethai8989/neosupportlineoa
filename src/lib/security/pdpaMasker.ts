/**
 * PDPA Smart Masking utility for external/shared views (e.g. Hospital Command Portal, Escalation Magic Link).
 * Masks patient identifiers (HN, AN), 13-digit Thai National IDs, and Thai mobile phone numbers
 * while preserving the last 3-4 digits for operational reference.
 */

function maskIdentifierDigits(rawValue: string, visibleTail = 3): string {
  const trimmed = rawValue.trim();
  if (trimmed.length <= visibleTail) {
    return '•'.repeat(trimmed.length);
  }
  const maskLen = Math.min(Math.max(trimmed.length - visibleTail, 3), 6);
  return `${'•'.repeat(maskLen)}${trimmed.slice(-visibleTail)}`;
}

// Matches HN / AN patterns such as "HN 67001234", "HN:123456", "AN-6700200", "hn. 554123"
const HN_AN_PATTERN = /\b(HN|AN)\s*([:#.\-\s]{0,3})\s*([A-Za-z0-9]{4,14})\b/gi;

// Matches 13-digit Thai National IDs (formatted or plain)
const THAI_CID_FORMATTED_PATTERN = /\b(\d)[-\s]?(\d{4})[-\s]?(\d{5})[-\s]?(\d{2})[-\s]?(\d)\b/g;

// Matches Thai mobile phone numbers (06x, 08x, 09x) formatted or plain
const THAI_PHONE_PATTERN = /\b(0[689]\d)[-\s]?(\d{3})[-\s]?(\d{4})\b/g;

export function maskSensitivePatientData(input: string | null | undefined): string {
  if (!input) return '';

  let masked = input;

  // 1. Mask HN / AN numbers -> e.g. "HN: ••••234"
  masked = masked.replace(
    HN_AN_PATTERN,
    (_match, label: string, _sep: string, code: string) =>
      `${label.toUpperCase()}: ${maskIdentifierDigits(code, 3)}`
  );

  // 2. Mask 13-digit Thai National ID -> "1-••••-•••••-••-7"
  masked = masked.replace(
    THAI_CID_FORMATTED_PATTERN,
    (_match, d1: string, _g2: string, _g3: string, _g4: string, d13: string) =>
      `${d1}-••••-•••••-••-${d13}`
  );

  // 3. Mask Thai mobile numbers -> "081-•••-5678"
  masked = masked.replace(
    THAI_PHONE_PATTERN,
    (_match, prefix: string, _mid: string, tail: string) => `${prefix}-•••-${tail}`
  );

  return masked;
}
