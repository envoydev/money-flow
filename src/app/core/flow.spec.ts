import { describe, expect, it } from 'vitest';
import { flowOf } from './flow';

describe('flowOf', () => {
  it.each([
    ['spend', 100, 'withdraw'],
    ['spend', -100, 'deposit'],
    ['planned', 100, 'withdraw'],
    ['planned', -100, 'deposit'],
    ['income', 100, 'deposit'],
    ['income', -100, 'withdraw'],
    ['transfer', 100, 'deposit'],
    ['transfer', -100, 'withdraw'],
    ['carry_over', 100, 'deposit'],
    ['carry_over', -100, 'withdraw'],
  ] as const)('reads a %s of %i as a %s', (direction, amountMinor, flow) => {
    expect(flowOf(direction, amountMinor)).toBe(flow);
  });
});
