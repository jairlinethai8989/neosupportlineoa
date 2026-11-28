export type DomainErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'INVALID_TRANSITION'
  | 'INTERNAL_ERROR';

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(
    code: DomainErrorCode,
    message: string,
    statusCode: number,
    details?: unknown
  ) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class UnauthorizedError extends DomainError {
  constructor(message = 'Unauthorized: valid session required') {
    super('UNAUTHORIZED', message, 401);
  }
}

export class ForbiddenError extends DomainError {
  constructor(message = 'Forbidden: insufficient permissions') {
    super('FORBIDDEN', message, 403);
  }
}

export class NotFoundError extends DomainError {
  constructor(message = 'Requested resource was not found') {
    super('NOT_FOUND', message, 404);
  }
}

export class ValidationError extends DomainError {
  constructor(message = 'Invalid input payload', details?: unknown) {
    super('VALIDATION_ERROR', message, 400, details);
  }
}

export class ConflictError extends DomainError {
  constructor(message = 'Resource conflict', details?: unknown) {
    super('CONFLICT', message, 409, details);
  }
}

export class InvalidTransitionError extends DomainError {
  constructor(fromStatus: string, toStatus: string) {
    super(
      'INVALID_TRANSITION',
      `Invalid ticket status transition from "${fromStatus}" to "${toStatus}"`,
      422,
      { fromStatus, toStatus }
    );
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}

export function toHttpStatus(error: unknown): number {
  return isDomainError(error) ? error.statusCode : 500;
}

export function toSafeErrorMessage(error: unknown, fallback = 'Unexpected server error'): string {
  if (isDomainError(error)) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
