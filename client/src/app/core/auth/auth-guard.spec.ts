import { Component } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { aUser } from '../../../testing/api-fixtures';
import { signedInGuard, signedOutGuard } from './auth-guard';
import { AuthService } from './auth';

@Component({ template: 'home page' })
class Home {}

@Component({ template: 'login page' })
class Login {}

describe('auth guards', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: '', component: Home, canActivate: [signedInGuard] },
          { path: 'transactions', component: Home, canActivate: [signedInGuard] },
          { path: 'login', component: Login, canActivate: [signedOutGuard] },
        ]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  async function visit(url: string, signedIn: boolean): Promise<void> {
    const harness = await RouterTestingHarness.create();
    const navigation = harness.navigateByUrl(url);
    const me = await vi.waitFor(() => http.expectOne('/api/auth/me'));
    if (signedIn) {
      me.flush({ user: aUser() });
    } else {
      me.flush(
        { error: { code: 'unauthenticated', message: 'x' } },
        { status: 401, statusText: 'Unauthorized' },
      );
    }
    await navigation;
  }

  it('sends a signed-out visit to / to /login', async () => {
    await visit('/', false);
    expect(TestBed.inject(Router).url).toBe('/login');
  });

  it('lets a signed-in visit to / stay', async () => {
    await visit('/', true);
    expect(TestBed.inject(Router).url).toBe('/');
  });

  it('sends a signed-in visit to /login to /', async () => {
    await visit('/login', true);
    expect(TestBed.inject(Router).url).toBe('/');
  });

  it('lets a signed-out visit to /login stay', async () => {
    await visit('/login', false);
    expect(TestBed.inject(Router).url).toBe('/login');
  });

  it('keeps the address asked for, without the search text, for after the login', async () => {
    await visit('/transactions?month=2026-11&q=coffee', false);
    expect(TestBed.inject(Router).url).toBe('/login?returnUrl=%2Ftransactions%3Fmonth%3D2026-11');
  });

  it('adds no return address for Home with only a search text', async () => {
    await visit('/?q=coffee', false);
    expect(TestBed.inject(Router).url).toBe('/login');
  });

  it('holds the address asked for until the server answers', async () => {
    const harness = await RouterTestingHarness.create();
    const navigation = harness.navigateByUrl('/transactions');
    (await vi.waitFor(() => http.expectOne('/api/auth/me'))).error(new ProgressEvent('error'));

    void TestBed.inject(AuthService).retry();
    http.expectOne('/api/auth/me').flush({ user: aUser() });
    await navigation;

    expect(TestBed.inject(Router).url).toBe('/transactions');
  });
});
