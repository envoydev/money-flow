import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalDay } from './local-day';

describe('LocalDay', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 15, 23, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps the day while the document is hidden', () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const day = TestBed.inject(LocalDay).day;
    expect(day()).toBe('2026-12-15');

    vi.setSystemTime(new Date(2026, 11, 16, 8, 0));
    document.dispatchEvent(new Event('visibilitychange'));

    expect(day()).toBe('2026-12-15');
  });

  it('reads the new day when a navigation starts, with the document visible all the time', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: '**', children: [] }])],
    });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const day = TestBed.inject(LocalDay).day;
    expect(day()).toBe('2026-12-15');

    vi.setSystemTime(new Date(2026, 11, 16, 8, 0));
    await TestBed.inject(Router).navigateByUrl('/other');

    expect(day()).toBe('2026-12-16');
  });

  it('removes its listener when destroyed', () => {
    const removed = vi.spyOn(document, 'removeEventListener');
    TestBed.inject(LocalDay);

    TestBed.resetTestingModule();

    expect(removed).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });
});
