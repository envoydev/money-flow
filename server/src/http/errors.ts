export type ErrorCode =
  | 'validation_failed'
  | 'invalid_credentials'
  | 'unauthenticated'
  | 'csrf_failed'
  | 'not_found'
  | 'conflict'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'rate_limited'
  | 'internal';

export interface ErrorEnvelope {
  readonly error: { readonly code: ErrorCode; readonly message: string };
}

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;

  constructor(statusCode: number, code: ErrorCode, message: string) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function envelope(code: ErrorCode, message: string): ErrorEnvelope {
  return { error: { code, message } };
}

const BY_STATUS: ReadonlyMap<number, { code: ErrorCode; message: string }> = new Map([
  [400, { code: 'validation_failed', message: 'The request is not valid.' }],
  [404, { code: 'not_found', message: 'Not found.' }],
  [409, { code: 'conflict', message: 'The request clashes with the current data.' }],
  [413, { code: 'payload_too_large', message: 'The request body is too large.' }],
  [415, { code: 'unsupported_media_type', message: 'Send the request body as JSON.' }],
  [429, { code: 'rate_limited', message: 'Too many attempts. Wait a minute and try again.' }],
]);

export function mapStatus(statusCode: number): { code: ErrorCode; message: string } | undefined {
  return BY_STATUS.get(statusCode);
}
