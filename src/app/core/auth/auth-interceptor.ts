import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { toApiProblem } from '../api/api-error';
import { Session } from './session';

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
        session.signOut();
        void router.navigateByUrl('/login');
      }
      return throwError(() => error);
    }),
  );
};
