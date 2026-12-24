import type { Signal } from '@angular/core';
import { type SchemaPath, validate } from '@angular/forms/signals';
import type { SameShape } from '../i18n/i18n';
import type { NEW_PASSWORD_MESSAGES } from './new-password.messages';

const MIN_PASSWORD = 12;
const MAX_PASSWORD = 256;

export function validateNewPassword(
  newPassword: SchemaPath<string>,
  repeat: SchemaPath<string>,
  m: Signal<SameShape<typeof NEW_PASSWORD_MESSAGES.en>>,
): void {
  validate(newPassword, ({ value }) => {
    const { length } = value();
    if (length < MIN_PASSWORD) return { kind: 'short', message: m().tooShort(MIN_PASSWORD) };
    return length > MAX_PASSWORD ? { kind: 'long', message: m().tooLong(MAX_PASSWORD) } : undefined;
  });
  validate(repeat, ({ value, valueOf }) =>
    value() === valueOf(newPassword) ? undefined : { kind: 'different', message: m().different },
  );
}
