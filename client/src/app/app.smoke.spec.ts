import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { Router } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { CURRENCIES } from '../testing/api-fixtures';
import { App } from './app';
import { appConfig } from './app.config';

describe('App smoke (real appConfig with Material)', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('boots signed in and renders the header, the eight nav links and the Log out and Menu buttons', async () => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(App);
    void TestBed.inject(Router).navigateByUrl('/settings');
    (await vi.waitFor(() => http.expectOne('/api/auth/me'))).flush({
      user: { id: 1, username: 'ada', name: 'Ada Lovelace' },
    });
    (await vi.waitFor(() => http.expectOne('/api/settings'))).flush({ periodStartDay: 16 });
    (await vi.waitFor(() => http.expectOne('/api/account/email'))).flush({
      email: null,
      waitingEmail: null,
      mail: { ready: true, missingKeys: [] },
    });
    (await vi.waitFor(() => http.expectOne((req) => req.url === '/api/unsettled'))).flush({
      items: [],
      nextCursor: null,
    });
    await fixture.whenStable();

    const loader = TestbedHarnessEnvironment.loader(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('aside')?.textContent).toContain('Money Flow');
    expect(await loader.getHarness(MatButtonHarness.with({ text: 'Log out' }))).toBeTruthy();
    expect(root.querySelector('nav.bottom-bar button.menu-button')?.textContent.trim()).toBe(
      'Menu',
    );
    const nav = [...root.querySelectorAll('nav.main-nav a')].map((a) => a.textContent.trim());
    expect(nav).toHaveLength(8);
    expect(root.querySelector('nav.main-nav a[aria-current="page"]')?.textContent.trim()).toBe(
      'Settings',
    );
  });

  it.each([
    ['/budget', 'Budget', ['/api/periods', '/api/currencies', '/api/names', '/api/budget']],
    ['/settings/categories', 'Categories and labels', ['/api/names']],
  ])('renders %s under the guard', async (url, heading, loads) => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(App);
    void TestBed.inject(Router).navigateByUrl(url);
    (await vi.waitFor(() => http.expectOne('/api/auth/me'))).flush({
      user: { id: 1, username: 'ada', name: 'Ada Lovelace' },
    });
    const bodies: Record<string, object> = {
      '/api/periods': {
        periods: [{ start: '2026-11-16', end: '2026-12-15', records: 0 }],
        current: { start: '2026-11-16', end: '2026-12-15' },
      },
      '/api/currencies': { items: CURRENCIES },
      '/api/names': { categories: [], labels: [] },
      '/api/budget': {
        month: '2026-12',
        period: { start: '2026-11-16', end: '2026-12-15' },
        lines: [],
      },
    };
    for (const path of loads) {
      (await vi.waitFor(() => http.expectOne((req) => req.url === path))).flush(bodies[path]!);
    }
    await fixture.whenStable();
    fixture.detectChanges();

    expect(TestBed.inject(Router).url).toBe(url);
    expect((fixture.nativeElement as HTMLElement).querySelector('main h1')?.textContent).toBe(
      heading,
    );
  });
});
