import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { aUser } from '../../../testing/api-fixtures';
import { LastUsed } from '../last-used';
import { AuthService } from './auth';
import { Session } from './session';

describe('AuthService', () => {
  let auth: AuthService;
  let session: Session;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    auth = TestBed.inject(AuthService);
    session = TestBed.inject(Session);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  describe('restore', () => {
    it('signs in on 200', async () => {
      const done = auth.restore();
      const user = aUser();
      http.expectOne({ method: 'GET', url: '/api/auth/me' }).flush({ user });
      await done;
      expect(session.state()).toEqual({ kind: 'signed-in', user });
    });

    it('signs out on 401', async () => {
      const done = auth.restore();
      http
        .expectOne('/api/auth/me')
        .flush(
          { error: { code: 'unauthenticated', message: 'x' } },
          { status: 401, statusText: 'Unauthorized' },
        );
      await done;
      expect(session.state()).toEqual({ kind: 'signed-out' });
    });

    it.each([
      ['no answer', (req: TestRequest) => req.error(new ProgressEvent('error'))],
      [
        'a server fault',
        (req: TestRequest) =>
          req.flush(
            { error: { code: 'internal', message: 'x' } },
            { status: 500, statusText: 'Server Error' },
          ),
      ],
    ])('keeps waiting, without a sign-out, on %s', async (_name, respond) => {
      const settled = vi.fn();
      void auth.restore().then(settled);
      respond(http.expectOne('/api/auth/me'));
      await Promise.resolve();
      expect(session.state()).toEqual({ kind: 'unreachable' });
      expect(settled).not.toHaveBeenCalled();
    });

    it('lets the waiting callers go on once a retry signs in', async () => {
      const waiting = auth.restore();
      http.expectOne('/api/auth/me').error(new ProgressEvent('error'));
      const retried = auth.retry();
      expect(session.state()).toEqual({ kind: 'unknown' });
      const user = aUser();
      http.expectOne('/api/auth/me').flush({ user });
      await Promise.all([waiting, retried]);
      expect(session.state()).toEqual({ kind: 'signed-in', user });
    });

    it('lets the waiting callers go on once a retry answers 401', async () => {
      const waiting = auth.restore();
      http.expectOne('/api/auth/me').error(new ProgressEvent('error'));
      const retried = auth.retry();
      http
        .expectOne('/api/auth/me')
        .flush(
          { error: { code: 'unauthenticated', message: 'x' } },
          { status: 401, statusText: 'Unauthorized' },
        );
      await Promise.all([waiting, retried]);
      expect(session.state()).toEqual({ kind: 'signed-out' });
    });

    it('calls me once however many callers wait', async () => {
      const first = auth.restore();
      const second = auth.restore();
      http.expectOne('/api/auth/me').flush({ user: aUser() });
      await Promise.all([first, second]);
      await auth.restore();
      expect(session.state().kind).toBe('signed-in');
    });
  });

  describe('login', () => {
    it('posts the credentials and signs in', async () => {
      const done = auth.login('sam', 'pw');
      const req = http.expectOne({ method: 'POST', url: '/api/auth/login' });
      expect(req.request.body).toEqual({ username: 'sam', password: 'pw' });
      const user = aUser();
      req.flush({ user });
      await done;
      expect(session.state()).toEqual({ kind: 'signed-in', user });
    });

    it('throws the ApiProblem and leaves the state alone on invalid credentials', async () => {
      const done = auth.login('sam', 'bad');
      http
        .expectOne('/api/auth/login')
        .flush(
          { error: { code: 'invalid_credentials', message: 'nope' } },
          { status: 401, statusText: 'Unauthorized' },
        );
      await expect(done).rejects.toEqual({ code: 'invalid_credentials', message: 'nope' });
      expect(session.state()).toEqual({ kind: 'unknown' });
    });

    it('lets a restore that got no answer go on after a login', async () => {
      const restoring = auth.restore();
      http.expectOne('/api/auth/me').error(new ProgressEvent('error'));
      const done = auth.login('sam', 'pw');
      http.expectOne('/api/auth/login').flush({ user: aUser() });
      await done;
      await restoring;
      await auth.restore();
      expect(session.state().kind).toBe('signed-in');
    });
  });

  describe('logout', () => {
    beforeEach(() => session.signIn(aUser()));

    it('forgets the category and account used last in this browser', async () => {
      const lastUsed = TestBed.inject(LastUsed);
      lastUsed.write(aUser().id, { category: 'ZZ-daily', account: 3 });
      const done = auth.logout();
      http.expectOne('/api/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
      await done;
      expect(lastUsed.read(aUser().id)).toEqual({});
    });

    it('forgets them too when the session had already ended on the server', async () => {
      const lastUsed = TestBed.inject(LastUsed);
      lastUsed.write(aUser().id, { category: 'ZZ-daily' });
      const done = auth.logout();
      // The interceptor signs the user out before logout() sees the 401.
      session.signOut();
      http
        .expectOne('/api/auth/logout')
        .flush(
          { error: { code: 'unauthenticated', message: 'x' } },
          { status: 401, statusText: 'Unauthorized' },
        );
      await done;
      expect(lastUsed.read(aUser().id)).toEqual({});
    });

    it('posts and signs out on 204', async () => {
      const done = auth.logout();
      http.expectOne({ method: 'POST', url: '/api/auth/logout' }).flush(null, {
        status: 204,
        statusText: 'No Content',
      });
      await done;
      expect(session.state()).toEqual({ kind: 'signed-out' });
    });

    it('signs out on 401', async () => {
      const done = auth.logout();
      http
        .expectOne('/api/auth/logout')
        .flush(
          { error: { code: 'unauthenticated', message: 'x' } },
          { status: 401, statusText: 'Unauthorized' },
        );
      await done;
      expect(session.state()).toEqual({ kind: 'signed-out' });
    });

    it('signs out on a network failure', async () => {
      const done = auth.logout();
      http.expectOne('/api/auth/logout').error(new ProgressEvent('error'));
      await done;
      expect(session.state()).toEqual({ kind: 'signed-out' });
    });

    it('reports the sign-out on 204, 401 and a network failure', async () => {
      const results: boolean[] = [];
      for (const respond of [
        (req: TestRequest) => req.flush(null, { status: 204, statusText: 'No Content' }),
        (req: TestRequest) =>
          req.flush(
            { error: { code: 'unauthenticated', message: 'x' } },
            { status: 401, statusText: 'Unauthorized' },
          ),
        (req: TestRequest) => req.error(new ProgressEvent('error')),
      ]) {
        session.signIn(aUser());
        const done = auth.logout();
        respond(http.expectOne('/api/auth/logout'));
        results.push(await done);
      }
      expect(results).toEqual([true, true, true]);
    });

    it('keeps the session and reports failure on 403', async () => {
      const done = auth.logout();
      http
        .expectOne('/api/auth/logout')
        .flush(
          { error: { code: 'csrf_failed', message: 'x' } },
          { status: 403, statusText: 'Forbidden' },
        );
      expect(await done).toBe(false);
      expect(session.state().kind).toBe('signed-in');
    });

    it('keeps the session and reports failure on 500', async () => {
      const done = auth.logout();
      http
        .expectOne('/api/auth/logout')
        .flush(
          { error: { code: 'internal', message: 'x' } },
          { status: 500, statusText: 'Server Error' },
        );
      expect(await done).toBe(false);
      expect(session.state().kind).toBe('signed-in');
    });
  });
});
