import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import { aPeriod } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../i18n/i18n';
import { PeriodHeader } from './period-header';

const PERIODS = [
  aPeriod({ start: '2026-12-16', end: '2027-01-15' }),
  aPeriod({ start: '2026-11-16', end: '2026-12-15' }),
  aPeriod({ start: '2026-10-16', end: '2026-11-15' }),
];

describe('PeriodHeader', () => {
  let fixture: ComponentFixture<PeriodHeader>;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const link = (name: string): HTMLAnchorElement | undefined =>
    Array.from(root().querySelectorAll('a')).find(
      (a) => (a.getAttribute('aria-label') ?? a.textContent.trim()) === name,
    );

  async function render(start: string, periods = PERIODS): Promise<void> {
    fixture.componentRef.setInput('periods', periods);
    fixture.componentRef.setInput('start', start);
    fixture.componentRef.setInput('path', '/period');
    await fixture.whenStable();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    fixture = TestBed.createComponent(PeriodHeader);
  });

  it('names the period by its start month with its range', async () => {
    await render('2026-11-16');

    expect(root().textContent).toContain('November 2026');
    expect(root().textContent).toContain('16 Nov - 15 Dec');
  });

  it('links Previous to the older period and Next to the newer one', async () => {
    await render('2026-11-16');

    expect(link('Previous period')?.getAttribute('href')).toBe('/period?period=2026-10-16');
    expect(link('Next period')?.getAttribute('href')).toBe('/period?period=2026-12-16');
    expect(link('Today')?.getAttribute('href')).toBe('/period');
  });

  it('has no Next at the newest period and no Previous at the oldest', async () => {
    await render('2026-12-16');
    expect(link('Next period')).toBeUndefined();

    await render('2026-10-16');
    expect(link('Previous period')).toBeUndefined();
  });

  it('links a start between two listed periods to both neighbours', async () => {
    await render('2026-11-01', [PERIODS[0]!, PERIODS[2]!]);

    expect(link('Previous period')?.getAttribute('href')).toBe('/period?period=2026-10-16');
    expect(link('Next period')?.getAttribute('href')).toBe('/period?period=2026-12-16');
  });

  it('names the chevron links and the period in Ukrainian', async () => {
    TestBed.inject(I18n).setLang('uk');
    await render('2026-11-16');

    expect(root().textContent).toContain('Листопад 2026');
    expect(link('Попередній період')?.getAttribute('href')).toBe('/period?period=2026-10-16');
    expect(link('Наступний період')).toBeDefined();
    expectNoEnglish(root());
    localStorage.clear();
  });
});
