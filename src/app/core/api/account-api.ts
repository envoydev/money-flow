import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Lang } from '../i18n/i18n';
import { sendApi } from './api-error';
import type { EmailState, SavedEmail } from './api-types';

const EMAIL_URL = '/api/account/email';

@Injectable({ providedIn: 'root' })
export class AccountApi {
  readonly #http = inject(HttpClient);

  email(): Promise<EmailState> {
    return sendApi(this.#http.get<EmailState>(EMAIL_URL));
  }

  saveEmail(email: string, currentPassword: string, language: Lang): Promise<SavedEmail> {
    return sendApi(this.#http.put<SavedEmail>(EMAIL_URL, { email, currentPassword, language }));
  }

  removeEmail(): Promise<void> {
    return sendApi(this.#http.delete<void>(EMAIL_URL));
  }

  confirmEmail(token: string): Promise<void> {
    return sendApi(this.#http.post<void>(`${EMAIL_URL}/confirm`, { token }));
  }

  changePassword(currentPassword: string, newPassword: string): Promise<void> {
    return sendApi(this.#http.put<void>('/api/auth/password', { currentPassword, newPassword }));
  }

  askForReset(email: string, language: Lang): Promise<void> {
    return sendApi(this.#http.post<void>('/api/auth/password/forgot', { email, language }));
  }

  resetPassword(token: string, newPassword: string): Promise<void> {
    return sendApi(this.#http.post<void>('/api/auth/password/reset', { token, newPassword }));
  }
}
