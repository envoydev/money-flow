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

/** Why a request was refused; the web shows its own text for each, in the user's language. */
export type Reason =
  | 'request_invalid'
  | 'not_a_day'
  | 'cursor_invalid'
  | 'limit_range'
  | 'year_range'
  | 'name_blank'
  | 'name_too_long'
  | 'note_too_long'
  | 'category_reserved'
  | 'label_reserved'
  | 'too_many_labels'
  | 'storage_needs_direction'
  | 'storage_unknown'
  | 'saving_needs_spend'
  | 'saving_unknown'
  | 'move_needs_difference'
  | 'opening_duplicate'
  | 'currency_unknown'
  | 'storages_full'
  | 'storage_name_taken'
  | 'storage_in_use'
  | 'cell_settled'
  | 'cell_has_record'
  | 'sheet_record'
  | 'move_leg'
  | 'bill_not_planned'
  | 'category_not_savings'
  | 'category_missing'
  | 'label_missing'
  | 'record_missing'
  | 'storage_missing'
  | 'cell_missing'
  | 'current_password_wrong'
  | 'password_too_short'
  | 'email_invalid'
  | 'email_taken'
  | 'email_not_set_up'
  | 'link_invalid';

/** Numbers only, so no user input travels in a refusal. */
export type ReasonParams = Readonly<Record<string, number>>;

export interface ErrorEnvelope {
  readonly error: {
    readonly code: ErrorCode;
    readonly message: string;
    readonly reason?: Reason;
    readonly params?: ReasonParams;
  };
}

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly reason: Reason | null;
  readonly params: ReasonParams | undefined;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    reason: Reason | null,
    params?: ReasonParams,
    cause?: unknown,
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.reason = reason;
    this.params = params;
  }
}

export function envelope(
  code: ErrorCode,
  message: string,
  reason?: Reason | null,
  params?: ReasonParams,
): ErrorEnvelope {
  return {
    error: {
      code,
      message,
      ...(reason ? { reason } : {}),
      ...(reason && params ? { params } : {}),
    },
  };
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
