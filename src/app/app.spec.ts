import { HttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PeriodList } from './core/api/api-types';
import { CURRENCIES, aPeriod } from '../testing/api-fixtures';
import { expectNoEnglish } from '../testing/no-english';
import { AddOpener } from './core/add-opener';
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
const SETTINGS_LOADS: Record<string, object> = {
  '/api/settings': { periodStartDay: 16 },
  '/api/unsettled': { items: [], nextCursor: null },
};
const HOME_BUDGET = {
  month: '2026-11',
  period: { start: '2026-11-16', end: '2026-12-15' },
  lines: [],
};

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

  // Home is a lazy chunk that asks for its cards in steps: wait for its first request, then answer until no new one comes.
  async function flushHomeLoads(): Promise<void> {
    const bodies: Record<string, object> = {
      '/api/periods': LIST,
      '/api/currencies': { items: CURRENCIES },
      '/api/storages': { items: [] },
      '/api/records/summary': { count: 0, totals: [] },
      '/api/totals/periods': { items: [] },
      '/api/names': { blocks: [], labels: [], icons: [] },
      '/api/budget': HOME_BUDGET,
      '/api/bills': { items: [] },
      '/api/records': { items: [], nextCursor: null },
    };
    let started = false;
    let quietRounds = 0;
    await vi.waitFor(
      () => {
        TestBed.tick();
        const open = http.match(() => true);
        for (const req of open) {
          const body =
            bodies[req.request.url] ??
            (/\/(blocks|balances)$/.test(req.request.url) ? [] : undefined);
          if (body === undefined) throw new Error(`unexpected request ${req.request.url}`);
          req.flush(body);
        }
        started ||= open.length > 0;
        quietRounds = started && open.length === 0 ? quietRounds + 1 : 0;
        expect(quietRounds).toBeGreaterThanOrEqual(3);
      },
      { timeout: 5000 },
    );
  }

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
    await flushHomeLoads();
    await settle();
    fixture.detectChanges();
    return router;
  }

  async function openStorages(router: Router): Promise<void> {
    void router.navigateByUrl('/accounts');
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
      expect(heading()?.textContent).toContain('Accounts');
    });
  });

  it('opens the period of a month link on Home and leaves focus where it was', async () => {
    const router = await openSignedIn('/?month=2026-12');
    const logOut = buttonNamed('Log out');
    logOut.focus();
    void router.navigateByUrl('/?month=2026-10');
    await flushHomeLoads();
    await settle();
    fixture.detectChanges();
    expect(root().querySelector('.switcher .range')?.textContent.trim()).toBe('16 Oct - 15 Nov');
    expect(document.activeElement).toBe(logOut);
  });

  it('renders Home at / for the current period and Home for October at /?month=2026-10', async () => {
    const router = await openSignedIn('/');
    expect(heading()?.textContent).toBe('Home');
    expect(root().querySelector('.switcher .range')?.textContent.trim()).toBe('16 Nov - 15 Dec');

    void router.navigateByUrl('/?month=2026-10');
    await flushHomeLoads();
    await settle();
    fixture.detectChanges();
    expect(heading()?.textContent).toBe('Home');
    expect(root().querySelector('.switcher .range')?.textContent.trim()).toBe('16 Oct - 15 Nov');
  });

  it('renders Home at / and the settings page at /settings', async () => {
    const router = await openSignedIn('/');
    expect(heading()?.textContent).toBe('Home');

    void router.navigateByUrl('/settings');
    await flushPageLoads(SETTINGS_LOADS);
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
    expect(router.url).toBe('/accounts');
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

  it('shows the eight main links in order and opens the settings page', async () => {
    const router = await openSignedIn('/');
    expect(navLinks()).toEqual([
      'Home',
      'Transactions',
      'Budget',
      'Bills',
      'Accounts',
      'Savings',
      'Reports',
      'Settings',
    ]);
    expect(navAnchors().map((a) => a.getAttribute('href'))).toEqual([
      '/',
      '/transactions',
      '/budget',
      '/bills',
      '/accounts',
      '/savings',
      '/reports',
      '/settings',
    ]);
    expect(root().querySelector('nav.main-nav a[aria-current="page"]')?.textContent.trim()).toBe(
      'Home',
    );

    navAnchors()
      .find((a) => a.textContent.trim() === 'Settings')
      ?.click();
    await flushPageLoads(SETTINGS_LOADS);
    await settle();
    fixture.detectChanges();
    expect(router.url).toBe('/settings');
    expect(root().querySelector('nav.main-nav a[aria-current="page"]')?.textContent.trim()).toBe(
      'Settings',
    );
  });

  it('shows the phone bar with Home, Transactions, Add, Budget and Menu', async () => {
    await openSignedIn('/');

    const items = Array.from(root().querySelectorAll('nav.bottom-bar a, nav.bottom-bar button'));
    expect(items.map((item) => item.textContent.trim())).toEqual([
      'Home',
      'Transactions',
      'Add',
      'Budget',
      'Menu',
    ]);
    expect(root().querySelector('nav.bottom-bar a[aria-current="page"]')?.textContent.trim()).toBe(
      'Home',
    );
  });

  it('opens the Add form from the round Add of the phone bar, with no link to /records/new', async () => {
    await openSignedIn('/');
    const add = root().querySelector<HTMLButtonElement>('nav.bottom-bar button.add');
    expect(add?.getAttribute('href') ?? null).toBeNull();
    expect(root().querySelector('a[href="/records/new"]')).toBeNull();

    add?.click();

    expect(TestBed.inject(AddOpener).request()).toEqual({ tab: 'spend' });
    await vi.waitFor(() => expect(document.querySelector('app-add-dialog')).not.toBeNull());
    await flushPageLoads({
      '/api/currencies': { items: CURRENCIES },
      '/api/storages': { items: [] },
      '/api/names': { blocks: [], labels: [] },
    });
    await flushPageLoads({ '/api/budget': HOME_BUDGET });
    TestBed.inject(AddOpener).close();
  });

  it('keeps the user name, theme and Log out in the side menu, and leaves the language to Settings', async () => {
    await openSignedIn('/');

    const side = root().querySelector('aside');
    expect(side?.textContent).toContain('Ada Lovelace');
    expect(side?.querySelector('app-theme-toggle') ?? null).not.toBeNull();
    expect(side?.querySelector('app-language-switch') ?? null).toBeNull();
    expect(side?.textContent).toContain('Log out');
  });

  it('opens and closes the side menu from the Menu button, and closes it on a navigation', async () => {
    const router = await openSignedIn('/');
    const menu = buttonNamed('Menu');
    const side = root().querySelector<HTMLElement>('aside');
    expect(menu.getAttribute('aria-controls')).toBe(side?.id);
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(side?.classList.contains('open')).toBe(false);

    menu.click();
    fixture.detectChanges();
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    expect(side?.classList.contains('open')).toBe(true);

    void router.navigateByUrl('/settings');
    await flushPageLoads(SETTINGS_LOADS);
    await settle();
    fixture.detectChanges();
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    expect(side?.classList.contains('open')).toBe(false);
  });

  it('leads the keyboard into the open side menu and back, and hides the page under it', async () => {
    await openSignedIn('/');
    const menu = buttonNamed('Menu');
    // jsdom is 1024px wide, where the phone bar is not drawn and cannot take focus.
    menu.closest('nav')?.style.setProperty('display', 'grid');
    const main = root().querySelector<HTMLElement>('main');

    menu.click();
    await settle();
    expect(document.activeElement).toBe(root().querySelector('aside a'));
    expect(main?.hasAttribute('inert')).toBe(true);

    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await settle();
    expect(root().querySelector('aside')?.classList.contains('open')).toBe(false);
    expect(document.activeElement).toBe(menu);
    expect(main?.hasAttribute('inert')).toBe(false);
  });

  it('gives the focus back to Menu when a menu link only changes the address of the page', async () => {
    const router = await openSignedIn('/');
    const menu = buttonNamed('Menu');
    menu.closest('nav')?.style.setProperty('display', 'grid');
    menu.click();
    await settle();

    await router.navigateByUrl('/?step=2');
    await settle();

    expect(document.activeElement).toBe(menu);
  });

  it('closes the side menu when the window grows past the phone width', async () => {
    await openSignedIn('/');
    buttonNamed('Menu').click();
    await settle();

    window.dispatchEvent(new Event('resize'));
    await settle();

    expect(root().querySelector('main')?.hasAttribute('inert')).toBe(false);
  });

  it('draws no shell header when signed out, so the login page holds the only theme and language controls', async () => {
    void TestBed.inject(Router).navigateByUrl('/');
    (await vi.waitFor(() => http.expectOne(ME_URL))).flush(
      { error: { code: 'unauthenticated', message: 'No session.' } },
      { status: 401, statusText: 'Unauthorized' },
    );
    await vi.waitFor(() => {
      TestBed.tick();
      expect(TestBed.inject(Router).url).toBe('/login');
      expect(root().querySelector('main app-theme-toggle')).not.toBeNull();
    });

    expect(root().querySelector('.app-header')).toBeNull();
    expect(root().querySelectorAll('app-theme-toggle')).toHaveLength(1);
    expect(root().querySelectorAll('app-language-switch')).toHaveLength(1);
  });

  it('speaks only Ukrainian in the side menu and the phone bar in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await openSignedIn('/');

    expect(navLinks()).toContain('Бюджет');
    for (const part of ['aside', 'nav.bottom-bar']) {
      const element = root().querySelector<HTMLElement>(part);
      expect(element).not.toBeNull();
      expectNoEnglish(element!, ['Ada Lovelace', 'MoneyFlow']);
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
    await flushHomeLoads();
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
    await flushHomeLoads();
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
