import { HttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PeriodList } from './core/api/api-types';
import { CURRENCIES, aPeriod } from '../testing/api-fixtures';
import { expectNoEnglish } from '../testing/no-english';
import { I18n } from './core/i18n/i18n';
import { App } from './app';
import { appConfig } from './app.config';

const ME_URL = '/api/auth/me';
const USER = { id: 1, username: 'ada', name: 'Ada Lovelace' };
const LIST: PeriodList = {
  periods: [
    aPeriod({ start: '2026-11-16', end: '2026-12-15' }),
    aPeriod({ start: '2026-10-16', end: '2026-11-15' }),
  ],
  current: { start: '2026-11-16', end: '2026-12-15' },
};
const NO_CHECK = { files: [], changedInApp: 0 };

describe('App', () => {
  let fixture: ComponentFixture<App>;
  let http: HttpTestingController;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;

  async function settle(): Promise<void> {
    await fixture.whenStable();
    TestBed.tick();
  }

  // A page is a lazy chunk: wait until each of its loads is in flight, then answer them.
  async function flushPageLoads(bodies: Record<string, object>): Promise<void> {
    const pending = new Set(Object.keys(bodies));
    await vi.waitFor(
      () => {
        TestBed.tick();
        for (const url of pending) {
          const body = bodies[url];
          for (const req of http.match((candidate) => candidate.url === url)) {
            if (body) req.flush(body);
            pending.delete(url);
          }
        }
        expect([...pending]).toEqual([]);
      },
      { timeout: 5000 },
    );
  }

  const flushPeriodLoads = (start: string) =>
    flushPageLoads({
      [`/api/periods/${start}/blocks`]: [],
      [`/api/periods/${start}/balances`]: [],
      [`/api/periods/${start}/check`]: NO_CHECK,
    });

  const flushPeriodPageLoads = async () => {
    await flushPageLoads({
      '/api/periods': LIST,
      '/api/currencies': { items: CURRENCIES },
      '/api/storages': { items: [] },
    });
    await flushPeriodLoads('2026-11-16');
  };

  const navAnchors = () => Array.from(root().querySelectorAll<HTMLAnchorElement>('nav.main-nav a'));
  const navLinks = () => navAnchors().map((a) => a.textContent.trim());

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(App);
    document.body.appendChild(root());
  });

  afterEach(() => {
    document.cookie = 'XSRF-TOKEN=; path=/; max-age=0';
    root().remove();
    vi.restoreAllMocks();
    http.verify();
  });

  async function openSignedIn(url: string): Promise<Router> {
    const router = TestBed.inject(Router);
    void router.navigateByUrl(url);
    (await vi.waitFor(() => http.expectOne(ME_URL))).flush({ user: USER });
    await flushPeriodPageLoads();
    await settle();
    fixture.detectChanges();
    return router;
  }

  async function openStorages(router: Router): Promise<void> {
    void router.navigateByUrl('/storages');
    await flushPageLoads({
      '/api/currencies': { items: CURRENCIES },
      '/api/storages': { items: [] },
    });
    await settle();
    fixture.detectChanges();
  }

  const heading = () => root().querySelector<HTMLElement>('main h1');
  const buttonNamed = (name: string) => {
    const found = Array.from(root().querySelectorAll('button')).find(
      (button) => button.textContent.trim() === name,
    );
    if (!found) throw new Error(`no ${name} button`);
    return found;
  };

  it('shows a loading line while the session check runs', async () => {
    void TestBed.inject(Router).navigateByUrl('/');
    const me = await vi.waitFor(() => http.expectOne(ME_URL));
    fixture.detectChanges();
    expect(root().querySelector('[role="status"]')?.textContent.trim()).toBe('Loading...');

    me.flush(
      { error: { code: 'unauthenticated', message: 'No session.' } },
      { status: 401, statusText: 'Unauthorized' },
    );
    await settle();
    fixture.detectChanges();
    expect(root().querySelector('[role="status"]')).toBeNull();
  });

  it('moves focus to the page heading after a move to another page', async () => {
    const router = await openSignedIn('/');
    await openStorages(router);
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(heading());
      expect(heading()?.textContent).toContain('Storages');
    });
  });

  it('opens the period of a month link and leaves focus where it was', async () => {
    const router = await openSignedIn('/?month=2026-12');
    const logOut = buttonNamed('Log out');
    logOut.focus();
    void router.navigateByUrl('/?month=2026-10');
    await flushPeriodLoads('2026-10-16');
    await settle();
    fixture.detectChanges();
    expect(heading()?.textContent).toContain('October 2026');
    expect(document.activeElement).toBe(logOut);
  });

  it('renders the period page at / and the settings page at /settings', async () => {
    const router = await openSignedIn('/');
    expect(heading()?.textContent).toContain('November 2026');

    void router.navigateByUrl('/settings');
    await flushPageLoads({ '/api/settings': { periodStartDay: 16 } });
    await settle();
    fixture.detectChanges();
    expect(router.url).toBe('/settings');
    expect(heading()?.textContent).toContain('Settings');
  });

  it('scrolls back to the top and focuses the heading from Back to top, on the same page', async () => {
    const router = await openSignedIn('/');
    await openStorages(router);
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    buttonNamed('Log out').focus();

    buttonNamed('Back to top').click();
    await settle();

    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
    expect(document.activeElement).toBe(heading());
    expect(router.url).toBe('/storages');
  });

  it('boots from the real appConfig and sends a 401 on the first navigation to the login route', async () => {
    const navigation = TestBed.inject(Router).navigateByUrl('/');

    const me = await vi.waitFor(() => http.expectOne(ME_URL));
    expect(me.request.method).toBe('GET');
    me.flush(
      { error: { code: 'unauthenticated', message: 'No session.' } },
      { status: 401, statusText: 'Unauthorized' },
    );

    await navigation;
    await settle();
    expect(TestBed.inject(Router).url).toBe('/login');
    expect(navLinks()).toEqual([]);
  });

  it('shows the main links when signed in and opens the storages page', async () => {
    const router = await openSignedIn('/');
    expect(navLinks()).toEqual([
      'Period',
      'Income',
      'Expected',
      'History',
      'Add',
      'Budget',
      'Categories',
      'Check',
      'Year',
      'Storages',
      'Settings',
    ]);
    expect(navAnchors().map((a) => a.getAttribute('href'))).toEqual([
      '/',
      '/block/income',
      '/expected',
      '/history',
      '/records/new',
      '/budget',
      '/categories',
      '/check',
      '/year',
      '/storages',
      '/settings',
    ]);
    expect(root().querySelector('nav.main-nav a[aria-current="page"]')?.textContent.trim()).toBe(
      'Period',
    );

    navAnchors()
      .find((a) => a.textContent.trim() === 'Storages')
      ?.click();
    await flushPageLoads({
      '/api/currencies': { items: CURRENCIES },
      '/api/storages': { items: [] },
    });
    await settle();
    fixture.detectChanges();
    expect(router.url).toBe('/storages');
    expect(root().querySelector('h1')?.textContent).toContain('Storages');
  });

  it('opens and closes the nav from the Menu button, and closes it on a navigation', async () => {
    const router = await openSignedIn('/');
    const menu = buttonNamed('Menu');
    const nav = root().querySelector<HTMLElement>('nav.main-nav');
    expect(menu.getAttribute('aria-controls')).toBe(nav?.id);
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(nav?.hidden).toBe(true);

    menu.click();
    fixture.detectChanges();
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    expect(nav?.hidden).toBe(false);

    void router.navigateByUrl('/settings');
    await flushPageLoads({ '/api/settings': { periodStartDay: 16 } });
    await settle();
    fixture.detectChanges();
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(nav?.hidden).toBe(true);
  });

  it('shows the brand, the theme toggle and the language switch in the header', async () => {
    await openSignedIn('/');

    const header = root().querySelector('header');
    expect(header?.textContent).toContain('MoneyFlow');
    expect(header?.querySelector('app-theme-toggle') ?? null).not.toBeNull();
    expect(header?.querySelector('app-language-switch') ?? null).not.toBeNull();
  });

  it('speaks only Ukrainian in the header and the sidebar in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await openSignedIn('/');

    expect(navLinks()).toContain('Бюджет');
    for (const part of ['header', 'aside']) {
      const element = root().querySelector<HTMLElement>(part);
      expect(element).not.toBeNull();
      expectNoEnglish(element!, ['Ada Lovelace']);
    }
    localStorage.clear();
  });

  it('sends X-XSRF-TOKEN on a POST through the appConfig HttpClient and none on a GET', () => {
    document.cookie = 'XSRF-TOKEN=t1; path=/';
    const client = TestBed.inject(HttpClient);

    client.post('/api/records', {}).subscribe();
    client.get('/api/records').subscribe();

    const post = http.expectOne((req) => req.method === 'POST' && req.url === '/api/records');
    const get = http.expectOne((req) => req.method === 'GET' && req.url === '/api/records');
    expect(post.request.headers.get('X-XSRF-TOKEN')).toBe('t1');
    expect(get.request.headers.has('X-XSRF-TOKEN')).toBe(false);
    post.flush({});
    get.flush({});
  });

  it('shows the signed-in name and Log out posts the logout and lands on /login', async () => {
    const router = TestBed.inject(Router);
    void router.navigateByUrl('/');
    (await vi.waitFor(() => http.expectOne(ME_URL))).flush({ user: USER });
    await flushPeriodPageLoads();
    await settle();

    expect(root().textContent).toContain('Ada Lovelace');
    const logOut = Array.from(root().querySelectorAll('button')).find(
      (button) => button.textContent.trim() === 'Log out',
    );
    if (!logOut) throw new Error('no Log out button');

    logOut.click();
    const logout = await vi.waitFor(() => http.expectOne('/api/auth/logout'));
    expect(logout.request.method).toBe('POST');
    logout.flush(null, { status: 204, statusText: 'No Content' });
    await settle();

    expect(router.url).toBe('/login');
    expect(root().querySelector('[role="alert"]')).toBeNull();
  });

  it('shows a Log out failed alert and stays on the page when the logout answers 500', async () => {
    const router = TestBed.inject(Router);
    void router.navigateByUrl('/');
    (await vi.waitFor(() => http.expectOne(ME_URL))).flush({ user: USER });
    await flushPeriodPageLoads();
    await settle();
    const urlBefore = router.url;

    const logOut = Array.from(root().querySelectorAll('button')).find(
      (button) => button.textContent.trim() === 'Log out',
    );
    if (!logOut) throw new Error('no Log out button');
    logOut.click();
    (await vi.waitFor(() => http.expectOne('/api/auth/logout'))).flush(
      { error: { code: 'internal', message: 'x' } },
      { status: 500, statusText: 'Server Error' },
    );
    await settle();

    expect(root().querySelector('[role="alert"]')?.textContent.trim()).toBe(
      'Log out failed - try again',
    );
    expect(router.url).toBe(urlBefore);
    expect(root().textContent).toContain('Ada Lovelace');
  });
});
