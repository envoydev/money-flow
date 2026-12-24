import { AppError } from '../http/errors.ts';

export function emailNotSetUp(): AppError {
  return new AppError(409, 'conflict', 'Email is not set up.', 'email_not_set_up');
}

export function linkInvalid(): AppError {
  return new AppError(
    400,
    'validation_failed',
    'This link does not work any more.',
    'link_invalid',
  );
}
