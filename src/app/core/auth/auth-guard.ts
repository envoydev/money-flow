import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { AuthService } from './auth';
import { withoutSearch } from './auth-interceptor';
import { Session } from './session';

function guardSession(
  wantSignedIn: boolean,
  redirect: (router: Router, url: string) => UrlTree,
): CanActivateFn {
  return async (_route, state) => {
    const session = inject(Session);
    const router = inject(Router);
    await inject(AuthService).restore();
    const isSignedIn = session.state().kind === 'signed-in';
    return isSignedIn === wantSignedIn ? true : redirect(router, state.url);
  };
}

export const signedInGuard = guardSession(true, (router, url) => {
  const returnUrl = withoutSearch(router, url);
  return router.createUrlTree(['/login'], {
    queryParams: returnUrl === '/' ? {} : { returnUrl },
  });
});

/** For a page that opens signed in and signed out: the shell shows no page before the check ends. */
export const sessionKnownGuard: CanActivateFn = async () => {
  await inject(AuthService).restore();
  return true;
};

export const signedOutGuard = guardSession(false, (router) => router.parseUrl('/'));
