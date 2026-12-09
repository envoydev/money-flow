import { CORE_MESSAGES } from './core.messages';
import { formatDay, formatPeriod, localMonth, localToday, monthLabel, shiftMonth } from './dates';

const UK = CORE_MESSAGES.uk;

describe('dates', () => {
  afterEach(() => vi.useRealTimers());

  it('reads today and this month in local time', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 0, 31, 23, 30));
    expect(localToday()).toBe('2026-01-31');
    expect(localMonth()).toBe('2026-01');
  });

  it.each([
    ['2026-01', -1, '2025-12'],
    ['2026-12', 1, '2027-01'],
    ['2026-03', 1, '2026-04'],
    ['2026-03', -14, '2025-01'],
  ])('shifts %s by %i to %s', (month, by, expected) => {
    expect(shiftMonth(month, by)).toBe(expected);
  });

  it('names a month in English', () => {
    expect(monthLabel('2026-04')).toBe('April 2026');
  });

  it.each([
    ['2026-12-07', '7 Dec 2026'],
    ['2026-01-31', '31 Jan 2026'],
    ['1999-05-01', '1 May 1999'],
  ])('formats the day %s as %s', (day, expected) => {
    expect(formatDay(day)).toBe(expected);
  });

  it('names a month and a day in Ukrainian', () => {
    expect(monthLabel('2026-11', UK)).toBe('Листопад 2026');
    expect(formatDay('2026-11-07', UK)).toBe('7 лист. 2026');
    expect(formatPeriod('2026-12-01', '2026-12-31', UK)).toBe('1 груд. 2026 - 31 груд. 2026');
  });

  it('formats a period as two days', () => {
    expect(formatPeriod('2026-12-01', '2026-12-31')).toBe('1 Dec 2026 - 31 Dec 2026');
  });
});
