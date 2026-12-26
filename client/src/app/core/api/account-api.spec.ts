import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AccountApi } from './account-api';
import type { EmailState } from './api-types';

const STATE: EmailState = {
  email: null,
  waitingEmail: 'zz@example.test',
  mail: { ready: true, missingKeys: [] },
};

const NO_CONTENT = { status: 204, statusText: 'No Content' };

describe('AccountApi', () => {
  let api: AccountApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(AccountApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads, saves and removes the email', async () => {
    const read = api.email();
    http.expectOne({ method: 'GET', url: '/api/account/email' }).flush(STATE);
    expect(await read).toEqual(STATE);

    const saved = api.saveEmail('zz@example.test', 'ZZ-now', 'uk');
    const put = http.expectOne({ method: 'PUT', url: '/api/account/email' });
    expect(put.request.body).toEqual({
      email: 'zz@example.test',
      currentPassword: 'ZZ-now',
      language: 'uk',
    });
    put.flush({ ...STATE, link: 'sent' });
    expect(await saved).toEqual({ ...STATE, link: 'sent' });

    const removed = api.removeEmail();
    http.expectOne({ method: 'DELETE', url: '/api/account/email' }).flush(null, NO_CONTENT);
    await removed;
  });

  it.each([
    {
      name: 'confirms the email',
      send: () => api.confirmEmail('ZZ-token'),
      method: 'POST',
      url: '/api/account/email/confirm',
      body: { token: 'ZZ-token' },
    },
    {
      name: 'changes the password',
      send: () => api.changePassword('ZZ-now', 'ZZ-new-password'),
      method: 'PUT',
      url: '/api/auth/password',
      body: { currentPassword: 'ZZ-now', newPassword: 'ZZ-new-password' },
    },
    {
      name: 'asks for a link to set a new password',
      send: () => api.askForReset('zz@example.test', 'en'),
      method: 'POST',
      url: '/api/auth/password/forgot',
      body: { email: 'zz@example.test', language: 'en' },
    },
    {
      name: 'sets a new password with the link',
      send: () => api.resetPassword('ZZ-token', 'ZZ-new-password'),
      method: 'POST',
      url: '/api/auth/password/reset',
      body: { token: 'ZZ-token', newPassword: 'ZZ-new-password' },
    },
  ])(
    '$name, the secret in the body and not in the address',
    async ({ send, method, url, body }) => {
      const sent = send();
      const pending = http.expectOne({ method, url });
      expect(pending.request.body).toEqual(body);
      expect(pending.request.urlWithParams).toBe(url);
      pending.flush(null, NO_CONTENT);
      await expect(sent).resolves.toBeNull();
    },
  );
});
