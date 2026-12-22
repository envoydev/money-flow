import { Component } from '@angular/core';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { aUser } from '../../../testing/api-fixtures';
import { authInterceptor } from './auth-interceptor';
import { Session } from './session';

@Component({ template: '' })
class Blank {}

describe('authInterceptor', () => {
  let http: HttpClient;
  let controller: HttpTestingController;
  let session: Session;
  let router: Router;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([
          { path: '', component: Blank },
          { path: 'login', component: Blank },
        ]),
      ],
    });
    http = TestBed.inject(HttpClient);
    controller = TestBed.inject(HttpTestingController);
    session = TestBed.inject(Session);
    router = TestBed.inject(Router);
  });

  afterEach(() => controller.verify());

  function unauthorized(code: string) {
    return [
      { error: { code, message: 'x' } },
      { status: 401, statusText: 'Unauthorized' },
    ] as const;
  }

  it('sends an ended session to /login with the page to return to', async () => {
    session.signIn(aUser());
    await router.navigateByUrl('/?month=2026-11');
    const result = firstValueFrom(http.get('/api/records'));
    const failure = expect(result).rejects.toMatchObject({ status: 401 });
    controller.expectOne('/api/records').flush(...unauthorized('unauthenticated'));
    await failure;
    await vi.waitFor(() =>
      expect(router.url).toBe('/login?expired=1&returnUrl=%2F%3Fmonth%3D2026-11'),
    );
  });

  it('leaves the searched text out of the address to return to', async () => {
    session.signIn(aUser());
    await router.navigateByUrl('/?month=2026-11&q=ZZ-secret');
    const failure = expect(firstValueFrom(http.get('/api/records'))).rejects.toMatchObject({
      status: 401,
    });
    controller.expectOne('/api/records').flush(...unauthorized('unauthenticated'));
    await failure;
    await vi.waitFor(() =>
      expect(router.url).toBe('/login?expired=1&returnUrl=%2F%3Fmonth%3D2026-11'),
    );
  });

  it('ends a 401 unauthenticated while signed in at /login, signed out', async () => {
    session.signIn(aUser());
    const result = firstValueFrom(http.get('/api/records'));
    const failure = expect(result).rejects.toMatchObject({ status: 401 });
    controller.expectOne('/api/records').flush(...unauthorized('unauthenticated'));
    await failure;
    await vi.waitFor(() => expect(router.url.startsWith('/login?expired=1')).toBe(true));
    expect(session.state()).toEqual({ kind: 'signed-out' });
  });

  it('leaves the state alone on a 401 invalid_credentials from login', async () => {
    session.signIn(aUser());
    const result = firstValueFrom(http.post('/api/auth/login', {}));
    const failure = expect(result).rejects.toMatchObject({ status: 401 });
    controller.expectOne('/api/auth/login').flush(...unauthorized('invalid_credentials'));
    await failure;
    expect(session.state().kind).toBe('signed-in');
    expect(router.url).toBe('/');
  });

  it('ignores a 401 from me while the session is unknown', async () => {
    const result = firstValueFrom(http.get('/api/auth/me'));
    const failure = expect(result).rejects.toMatchObject({ status: 401 });
    controller.expectOne('/api/auth/me').flush(...unauthorized('unauthenticated'));
    await failure;
    expect(session.state()).toEqual({ kind: 'unknown' });
    expect(router.url).toBe('/');
  });

  it('passes other failures through untouched', async () => {
    session.signIn(aUser());
    const result = firstValueFrom(http.get('/api/records'));
    const failure = expect(result).rejects.toMatchObject({ status: 500 });
    controller.expectOne('/api/records').flush(null, { status: 500, statusText: 'Server Error' });
    await failure;
    expect(session.state().kind).toBe('signed-in');
  });
});
