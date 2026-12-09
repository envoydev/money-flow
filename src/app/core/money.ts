import { CORE_EN, type CoreMessages } from './core.messages';

export type ParseAmountResult =
  { ok: true; minor: number } | { ok: false; reason: 'format' | 'zero' | 'range' | 'precision' };

const AMOUNT_PATTERN = /^(\d*)(?:([.,])(\d*))?$/;
const MAX_SIGNIFICANT_DIGITS = 15;

export function parseAmount(text: string, exponent: number): ParseAmountResult {
  const match = AMOUNT_PATTERN.exec(text.trim());
  if (!match) return { ok: false, reason: 'format' };

  const whole = match[1] ?? '';
  const separator = match[2];
  const fraction = match[3] ?? '';
  if (whole === '' && fraction === '') return { ok: false, reason: 'format' };
  if (fraction.length > exponent || (separator !== undefined && exponent === 0)) {
    return { ok: false, reason: 'precision' };
  }

  const digits = (whole + fraction.padEnd(exponent, '0')).replace(/^0+/, '');
  if (digits === '') return { ok: false, reason: 'zero' };
  if (digits.length > MAX_SIGNIFICANT_DIGITS) return { ok: false, reason: 'range' };
  return { ok: true, minor: Number(digits) };
}

export function formatMinor(minor: number, exponent: number): string {
  const sign = minor < 0 ? '-' : '';
  const digits = Math.abs(minor)
    .toString()
    .padStart(exponent + 1, '0');
  if (exponent === 0) return sign + digits;
  const split = digits.length - exponent;
  return `${sign}${digits.slice(0, split)}.${digits.slice(split)}`;
}

export function amountErrorText(
  text: string,
  exponent: number,
  m: CoreMessages = CORE_EN,
): string | undefined {
  if (!text.trim()) return m.amountEmpty;
  const parsed = parseAmount(text, exponent);
  if (parsed.ok) return undefined;
  switch (parsed.reason) {
    case 'format':
      return m.amountFormat;
    case 'zero':
      return m.amountZero;
    case 'range':
      return m.amountRange;
    case 'precision':
      return exponent === 0 ? m.amountNoDecimals : m.amountDecimals(exponent);
  }
}

const GROUP_SEPARATOR = '\u00a0';
const GROUP_SIZE = 3;

export function formatAmount(minor: number, exponent: number): string {
  const plain = formatMinor(minor, exponent);
  const sign = plain.startsWith('-') ? '-' : '';
  const [whole = '', fraction] = plain.slice(sign.length).split('.');
  const groups: string[] = [];
  for (let end = whole.length; end > 0; end -= GROUP_SIZE) {
    groups.unshift(whole.slice(Math.max(0, end - GROUP_SIZE), end));
  }
  const grouped = sign + groups.join(GROUP_SEPARATOR);
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

export function formatMoney(minor: number, exponent: number, code: string): string {
  return `${formatAmount(minor, exponent)} ${code}`;
}
