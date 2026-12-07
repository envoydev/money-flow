import { describe, expect, it } from 'vitest';
import { formatAmount, formatMinor, formatMoney, parseAmount } from './money';

describe('parseAmount', () => {
  it.each([
    ['0.29', 2, 29],
    ['1,5', 2, 150],
    ['  12.30 ', 2, 1230],
    ['007', 2, 700],
    ['.5', 2, 50],
    ['1234', 0, 1234],
    ['999999999999999', 0, 999999999999999],
  ])('parses %j at exponent %i to %i', (text, exponent, minor) => {
    expect(parseAmount(text, exponent)).toEqual({ ok: true, minor });
  });

  it.each([
    ['12.345', 2, 'precision'],
    ['1.5', 0, 'precision'],
    ['0', 2, 'zero'],
    ['0.00', 2, 'zero'],
    ['9999999999999999', 0, 'range'],
    ['10000000000000', 2, 'range'],
    ['', 2, 'format'],
    ['.', 2, 'format'],
    ['abc', 2, 'format'],
    ['-5', 2, 'format'],
    ['1.2.3', 2, 'format'],
    ['1 000', 2, 'format'],
  ] as const)('rejects %j at exponent %i as %s', (text, exponent, reason) => {
    expect(parseAmount(text, exponent)).toEqual({ ok: false, reason });
  });
});

describe('formatMinor', () => {
  it.each([
    [-5, 2, '-0.05'],
    [1234, 0, '1234'],
    [5, 2, '0.05'],
    [150, 2, '1.50'],
    [-123456, 2, '-1234.56'],
    [7, 3, '0.007'],
  ])('formats %i at exponent %i as %s', (minor, exponent, text) => {
    expect(formatMinor(minor, exponent)).toBe(text);
  });
});

describe('formatAmount', () => {
  it.each([
    [-2209030, 2, '-22\u00a0090.30'],
    [122441575, 2, '1\u00a0224\u00a0415.75'],
    [100000, 2, '1\u00a0000.00'],
    [99999, 2, '999.99'],
    [-5, 2, '-0.05'],
    [1234567, 0, '1\u00a0234\u00a0567'],
    [7, 3, '0.007'],
  ])('groups %i at exponent %i as %j', (minor, exponent, text) => {
    expect(formatAmount(minor, exponent)).toBe(text);
  });
});

describe('formatMoney', () => {
  it('adds the currency code after the grouped amount', () => {
    expect(formatMoney(122441575, 2, 'USD')).toBe('1\u00a0224\u00a0415.75 USD');
  });
});
