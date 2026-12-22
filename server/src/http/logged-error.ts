import { pgErrorOf } from './validation.ts';

export type LoggedError = {
  readonly type: string;
  readonly message: string;
  readonly stack: string;
  readonly code?: string;
  readonly constraint?: string | undefined;
  readonly cause?: LoggedError;
};

function codeOf(error: Error): string | undefined {
  return 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}

/** A PostgreSQL error's `detail` can hold the refused row, so only these fields of an error are logged. */
export function loggedError(error: unknown): LoggedError {
  if (!(error instanceof Error)) return { type: typeof error, message: String(error), stack: '' };
  const code = codeOf(error);
  return {
    type: error.name,
    message: error.message,
    ...(code === undefined ? {} : { code }),
    ...(pgErrorOf(error) ?? {}),
    stack: error.stack ?? '',
    ...(error.cause === undefined ? {} : { cause: loggedError(error.cause) }),
  };
}

/** For a terminal line: what kind of error it is, without its message, which can hold private text. */
export function errorLabel(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const database = pgErrorOf(error);
  if (database) {
    const on = database.constraint === undefined ? '' : ` on ${database.constraint}`;
    return `database error ${database.code}${on}`;
  }
  const code = codeOf(error);
  return code === undefined ? error.name : `${error.name} ${code}`;
}
