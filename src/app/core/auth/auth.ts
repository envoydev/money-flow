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
  #answered: (() => void) | undefined;

  /** Pending until it is known who is signed in: a server that does not answer says nothing. */
  restore(): Promise<void> {
    this.#restoring ??= new Promise((resolve) => {
      this.#answered = resolve;
      void this.#loadCurrentUser();
    });
    return this.#restoring;
  }

  async retry(): Promise<void> {
    this.#session.startCheck();
    await this.#loadCurrentUser();
  }

  async login(username: string, password: string): Promise<void> {
    const { user } = await firstValueFrom(
      this.#http
        .post<{ user: User }>('/api/auth/login', { username, password })
        .pipe(catchError((error: unknown) => throwError(() => toApiProblem(error)))),
    );
    this.#restoring = Promise.resolve();
    this.#session.signIn(user);
    this.#answered?.();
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
    } catch (error) {
      if (asApiProblem(error).code !== 'unauthenticated') {
        this.#session.markUnreachable();
        return;
      }
      this.#session.signOut();
    }
    this.#answered?.();
  }
}
