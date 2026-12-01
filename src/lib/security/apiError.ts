import 'server-only';
import { NextResponse } from 'next/server';

/**
 * Error whose message is explicitly safe to present to end users.
 * Any other unexpected error is logged server-side and replaced with
 * a safe generic fallback message per IP-MS-15 (5.3 & 5.4.3).
 */
export class PublicApiError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'PublicApiError';
    this.status = status;
  }
}

export function safeApiErrorResponse(
  error: unknown,
  fallbackMessage = 'เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่อีกครั้ง',
  defaultStatus = 500,
  context = 'API',
) {
  if (error instanceof PublicApiError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }

  console.error(`[${context}]`, error);
  return NextResponse.json({ error: fallbackMessage }, { status: defaultStatus });
}
