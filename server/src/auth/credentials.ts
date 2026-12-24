import { AppError } from '../http/errors.ts';

export const USERNAME = /^[a-z0-9._-]{3,32}$/;
export const MIN_PASSWORD = 12;
export const MAX_PASSWORD = 256;

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Runs before the slow hash; the login takes no longer password than MAX_PASSWORD. */
export function checkNewPassword(password: string): void {
  if (password.length < MIN_PASSWORD) {
    throw new AppError(
      400,
      'validation_failed',
      `The new password must have at least ${MIN_PASSWORD} characters.`,
      'password_too_short',
      { min: MIN_PASSWORD },
    );
  }
  if (password.length > MAX_PASSWORD) {
    throw new AppError(
      400,
      'validation_failed',
      `The new password must have at most ${MAX_PASSWORD} characters.`,
      'request_invalid',
    );
  }
}
