import { signal } from '@angular/core';
import { resetOnPeriod } from './reset-on-period';

describe('resetOnPeriod', () => {
  it('keeps a written value until another period is selected', () => {
    const start = signal<string | undefined>('2026-11-16');
    const open = resetOnPeriod(start, false);

    open.set(true);
    expect(open()).toBe(true);

    start.set('2026-10-16');
    expect(open()).toBe(false);
  });
});
