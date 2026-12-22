import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { catchError, firstValueFrom, throwError } from 'rxjs';
import { asApiProblem, toApiProblem } from '../api/api-error';
import { User } from '../api/api-types';
import { LastUsed } from '../last-used';
import { Session } from './session';

@Injectable({ providedIn: 'root' })
export class AuthService {
  readonly #http = inject(HttpClient);
  readonly #session = inject(Session);
  readonly #lastUsed = inject(LastUsed);
  #restoring: Promise<void> | undefined;

  restore(): Promise<void> {
    this.#restoring ??= this.#loadCurrentUser();
    return this.#restoring;
  }

  async login(username: string, password: string): Promise<void> {
    const { user } = await firstValueFrom(
      this.#http
        .post<{ user: User }>('/api/auth/login', { username, password })
        .pipe(catchError((error: unknown) => throwError(() => toApiProblem(error)))),
    );
    this.#restoring = Promise.resolve();
    this.#session.signIn(user);
  }

  async logout(): Promise<boolean> {
    const user = this.#session.user();
    try {
      await firstValueFrom(this.#http.post<void>('/api/auth/logout', null));
    } catch (error: unknown) {
      const { code } = asApiProblem(error);
      // An ended session or an unreachable server means the local sign-out is the outcome anyway;
      // a rejected request (csrf_failed) or a server fault leaves the session live, so stay in.
      if (code !== 'unauthenticated' && code !== 'network') return false;
    }
    if (user !== undefined) this.#lastUsed.clear(user.id);
    this.#session.signOut();
    return true;
  }

  async #loadCurrentUser(): Promise<void> {
    try {
      const { user } = await firstValueFrom(this.#http.get<{ user: User }>('/api/auth/me'));
      this.#session.signIn(user);
    } catch {
      this.#session.signOut();
    }
  }
}
