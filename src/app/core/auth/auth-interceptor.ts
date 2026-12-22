import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { toApiProblem } from '../api/api-error';
import { Session } from './session';

/** What was searched for is private text, so it stays out of the login address. */
export function withoutSearch(router: Router, url: string): string {
  const tree = router.parseUrl(url);
  const { q: _q, ...queryParams } = tree.queryParams;
  tree.queryParams = queryParams;
  return router.serializeUrl(tree);
}

export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const session = inject(Session);
  const router = inject(Router);
  return next(request).pipe(
    catchError((error: unknown) => {
      const endsSession =
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        toApiProblem(error).code === 'unauthenticated' &&
        session.state().kind === 'signed-in';
      if (endsSession) {
        const returnUrl = withoutSearch(router, router.url);
        session.signOut();
        void router.navigateByUrl(
          router.createUrlTree(['/login'], { queryParams: { expired: 1, returnUrl } }),
        );
      }
      return throwError(() => error);
    }),
  );
};
