import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { aPeriod } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { AddOpener } from '../add-opener';
import type { PeriodList } from '../api/api-types';
import { I18n } from '../i18n/i18n';
import { injectPeriodSelection } from '../period/period-selection';
import { PageHeader } from './page-header';

const LIST: PeriodList = {
  periods: [
    aPeriod({ start: '2026-12-16', end: '2027-01-15' }),
    aPeriod({ start: '2026-11-16', end: '2026-12-15' }),
    aPeriod({ start: '2026-10-16', end: '2026-11-15' }),
  ],
  current: { start: '2026-12-16', end: '2027-01-15' },
};

@Component({
  imports: [PageHeader],
  template: `<app-page-header title="Home"><button type="button">Extra</button></app-page-header>`,
})
class Host {}

@Component({
  imports: [PageHeader],
  template: `<app-page-header title="Home" />
    <p class="picked">{{ selection.start() }}</p>`,
})
class PageWithPeriod {
  protected readonly selection = injectPeriodSelection();
}

@Component({
  imports: [PageHeader],
  template: `<app-page-header title="Settings" [withPeriod]="false" />`,
})
class PageWithoutPeriod {}

@Component({
  imports: [PageHeader],
  template: `<app-page-header
    title="ZZ-Inner"
    [withPeriod]="false"
    [back]="{ to: '/settings', text: 'ZZ-Back' }"
  />`,
})
class InnerPage {}

describe('PageHeader', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const control = (name: string): HTMLElement | undefined =>
    Array.from(root().querySelectorAll<HTMLElement>('a, button')).find(
      (element) => (element.getAttribute('aria-label') ?? element.textContent.trim()) === name,
    );

  async function open(url: string): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    http.expectOne((req) => req.url === '/api/periods').flush(LIST);
    await harness.fixture.whenStable();
    harness.detectChanges();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '', component: Host }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('shows the title, the period as dates and the page actions', async () => {
    await open('/?period=2026-11-16');

    expect(root().querySelector('h1')?.textContent).toBe('Home');
    expect(root().textContent).toContain('16 Nov - 15 Dec');
    expect(control('Extra')).toBeDefined();
  });

  it('moves ?period by one on Previous and Next', async () => {
    await open('/?period=2026-11-16');

    control('Previous period')?.click();
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/?period=2026-10-16');

    harness.detectChanges();
    control('Next period')?.click();
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/?period=2026-11-16');
  });

  it('moves the focus to the other arrow when the pressed one has no more periods', async () => {
    await open('/?period=2026-11-16');
    const previous = control('Previous period');
    previous?.focus();

    previous?.click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    await harness.fixture.whenStable();

    expect(control('Previous period')?.hasAttribute('disabled')).toBe(true);
    expect(document.activeElement).toBe(control('Next period'));
  });

  it('leaves the focus alone when a later address change reaches the last period', async () => {
    await open('/?period=2026-10-16');
    control('Next period')?.click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    const add = control('Add');
    add?.focus();

    await TestBed.inject(Router).navigateByUrl('/?period=2026-12-16');
    harness.detectChanges();
    await harness.fixture.whenStable();

    expect(control('Next period')?.hasAttribute('disabled')).toBe(true);
    expect(document.activeElement).toBe(add);
  });

  it('disables Previous at the oldest period and Next at the newest', async () => {
    await open('/?period=2026-10-16');
    expect(control('Previous period')?.hasAttribute('disabled')).toBe(true);
    expect(control('Next period')?.hasAttribute('disabled')).toBe(false);

    await TestBed.inject(Router).navigateByUrl('/?period=2026-12-16');
    harness.detectChanges();
    expect(control('Next period')?.hasAttribute('disabled')).toBe(true);
  });

  it('asks the shell for the Add form from a button, with no address change', async () => {
    await open('/?period=2026-11-16');

    const add = control('Add');
    expect(add?.tagName).toBe('BUTTON');
    add?.click();

    expect(TestBed.inject(AddOpener).request()).toEqual({ tab: 'spend' });
    expect(TestBed.inject(Router).url).toBe('/?period=2026-11-16');
  });

  it('asks for no periods and shows no switcher when the page has no period', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '', component: PageWithoutPeriod }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/');
    await harness.fixture.whenStable();
    harness.detectChanges();

    http.expectNone((req) => req.url === '/api/periods');
    expect(root().querySelector('.switcher')).toBeNull();
    expect(root().querySelector('h1')?.textContent).toBe('Settings');
  });

  it('shows the back link above the title, as a real link with an arrow', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '', component: InnerPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/');
    harness.detectChanges();

    const links = root().querySelectorAll<HTMLAnchorElement>('app-back-link a');
    expect(links).toHaveLength(1);
    const link = links[0];
    expect(link?.getAttribute('href')).toBe('/settings');
    expect(link?.textContent.trim()).toBe('ZZ-Back');
    expect(link?.querySelector('svg')).not.toBeNull();
    const title = root().querySelector('h1');
    expect(
      title && link && link.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows no back link on a page that names none', async () => {
    await open('/?period=2026-11-16');

    expect(root().querySelector('app-back-link, a.back')).toBeNull();
  });

  it('asks /api/periods once when the page and its header both read the period', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '', component: PageWithPeriod }]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/?period=2026-11-16');

    http.expectOne((req) => req.url === '/api/periods').flush(LIST);
    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(root().textContent).toContain('16 Nov - 15 Dec');
    expect(root().querySelector('.picked')?.textContent).toBe('2026-11-16');
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open('/?period=2026-11-16');

    expect(control('Додати')).toBeDefined();
    expectNoEnglish(root(), ['Home', 'Extra']);
    localStorage.clear();
  });
});
