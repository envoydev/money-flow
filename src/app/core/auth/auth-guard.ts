import { inject } from '@angular/core';
import { CanActivateFn, Router, UrlTree } from '@angular/router';
import { AuthService } from './auth';
import { Session } from './session';

function guardSession(wantSignedIn: boolean, redirectTo: string): () => Promise<true | UrlTree> {
  return async () => {
    const session = inject(Session);
    const router = inject(Router);
    await inject(AuthService).restore();
    const isSignedIn = session.state().kind === 'signed-in';
    return isSignedIn === wantSignedIn ? true : router.parseUrl(redirectTo);
  };
}

export const signedInGuard: CanActivateFn = guardSession(true, '/login');

export const signedOutGuard: CanActivateFn = guardSession(false, '/');
