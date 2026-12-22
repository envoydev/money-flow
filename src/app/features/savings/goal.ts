import type { SavingsGoal } from '../../core/api/savings-api';
import type { CoreMessages } from '../../core/core.messages';
import { isDay } from '../../core/dates';
import { amountErrorText, parseAmount } from '../../core/money';

const PERCENT = 100;

export function targetError(
  target: string,
  exponent: number,
  core: CoreMessages,
): string | undefined {
  return amountErrorText(target, exponent, core);
}

export function isValidDue(dueOn: string): boolean {
  return dueOn === '' || isDay(dueOn);
}

/** Call only after `targetError` and `isValidDue` found nothing. */
export function toGoal(target: string, dueOn: string, exponent: number): SavingsGoal {
  const parsed = parseAmount(target, exponent);
  if (!parsed.ok) throw new Error('target validated before submit');
  return { targetMinor: parsed.minor, dueOn: dueOn === '' ? null : dueOn };
}

export function goalPercent(savedMinor: number, targetMinor: number): number {
  return Math.min(PERCENT, Math.floor((Math.max(0, savedMinor) * PERCENT) / targetMinor));
}

/**
 * What must be put in each month to reach the goal by its day: whole minor units rounded up,
 * and null when there is no date or it has come.
 */
export function monthlyNeed(leftMinor: number, dueOn: string | null, today: string): number | null {
  if (dueOn === null || dueOn <= today || leftMinor <= 0) return null;
  const [dueYear = 0, dueMonth = 0, dueDay = 0] = dueOn.split('-').map(Number);
  const [year = 0, month = 0, day = 0] = today.split('-').map(Number);
  const whole = (dueYear - year) * 12 + (dueMonth - month) - (dueDay < day ? 1 : 0);
  return Math.ceil(leftMinor / Math.max(1, whole));
}
