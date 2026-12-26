import { describe, expect, it } from 'vitest';
import { CORE_MESSAGES } from '../core.messages';
import { periodForMonth, periodRange, periodTitle, selectedStart } from './period';

const UK = CORE_MESSAGES.uk;

const periods = [
  { start: '2026-04-16', end: '2026-05-15', records: 3 },
  { start: '2026-03-16', end: '2026-04-15', records: 2 },
  { start: '2026-02-16', end: '2026-03-15', records: 1 },
];

describe('period names', () => {
  it('names a period by its start month', () => {
    expect(periodTitle('2026-10-16')).toBe('October 2026');
    expect(periodTitle('2026-12-16')).toBe('December 2026');
  });

  it('reads the range as start day and month to end day and month', () => {
    expect(periodRange('2026-10-16', '2026-11-15')).toBe('16 Oct - 15 Nov');
    expect(periodRange('2026-12-16', '2027-01-15')).toBe('16 Dec - 15 Jan');
  });

  it('names a period and its range in Ukrainian', () => {
    expect(periodTitle('2026-11-16', UK)).toBe('Листопад 2026');
    expect(periodRange('2026-11-16', '2026-12-15', UK)).toBe('16 лист. - 15 груд.');
  });
});

describe('periodForMonth', () => {
  it('finds the period that starts in the month', () => {
    expect(periodForMonth(periods, '2026-03')?.start).toBe('2026-03-16');
  });

  it('finds nothing for a month where no period starts', () => {
    expect(periodForMonth(periods, '2026-07')).toBeUndefined();
  });
});

const LIST = { periods, current: { start: '2026-04-16', end: '2026-05-15' } };

describe('selectedStart', () => {
  it('takes a real ?period day as it is, even before the list loads', () => {
    expect(selectedStart({ period: '2026-03-16' }, undefined)).toBe('2026-03-16');
  });

  it('opens the current period with no query and waits for the list', () => {
    expect(selectedStart({}, LIST)).toBe('2026-04-16');
    expect(selectedStart({}, undefined)).toBeUndefined();
  });

  it('opens the period that starts in ?month, else the current one', () => {
    expect(selectedStart({ month: '2026-03' }, LIST)).toBe('2026-03-16');
    expect(selectedStart({ month: '2025-01' }, LIST)).toBe('2026-04-16');
  });

  it('ignores a malformed ?period', () => {
    expect(selectedStart({ period: '2026-13-01' }, LIST)).toBe('2026-04-16');
  });
});
