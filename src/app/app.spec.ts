import { HttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CURRENCIES } from '../testing/api-fixtures';
import { App } from './app';
import { appConfig } from './app.config';

const ME_URL = '/api/auth/me';
const USER = { id: 1, username: 'ada', name: 'Ada Lovelace' };

describe('App', () => {
  let fixture: ComponentFixture<App>;
  let http: HttpTestingController;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;

  async function settle(): Promise<void> {
    await fixture.whenStable();
    TestBed.tick();
  }

  // The records page is a lazy chunk: wait until both of its loads are in flight, then answer them.
  async function flushRecordsPageLoads(): Promise<void> {
    let pending = 2;
    await vi.waitFor(
      () => {
        TestBed.tick();
        for (const req of http.match((candidate) => candidate.url === '/api/currencies')) {
          req.flush({ items: CURRENCIES });
          pending--;
        }
        for (const req of http.match((candidate) => candidate.url === '/api/records')) {
          req.flush({ items: [], nextCursor: null });
          pending--;
        }
        expect(pending).toBe(0);
      },
      { timeout: 5000 },
    );
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(App);
  });

  afterEach(() => {
    document.cookie = 'XSRF-TOKEN=; path=/; max-age=0';
    http.verify();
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
    await flushRecordsPageLoads();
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
    await flushRecordsPageLoads();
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
