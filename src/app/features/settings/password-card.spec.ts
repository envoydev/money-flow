import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { aUser } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { authInterceptor } from '../../core/auth/auth-interceptor';
import { Session } from '../../core/auth/session';
import { I18n } from '../../core/i18n/i18n';
import { PasswordCard } from './password-card';

const URL = '/api/auth/password';
const NOW = 'ZZ-now-password';
const NEW = 'ZZ-new-password';

describe('PasswordCard', () => {
  let fixture: ComponentFixture<PasswordCard>;
  let http: HttpTestingController;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ').trim();
  const fields = (): HTMLInputElement[] => [
    ...root().querySelectorAll<HTMLInputElement>('input[type="password"]'),
  ];
  const alert = (): string => root().querySelector('[role="alert"]')?.textContent.trim() ?? '';
  const status = (): string => root().querySelector('[role="status"]')?.textContent.trim() ?? '';

  async function settled(check: () => void): Promise<void> {
    await vi.waitFor(() => {
      fixture.detectChanges();
      check();
    });
  }

  async function submit(...values: [current: string, next: string, repeat: string]): Promise<void> {
    fields().forEach((input, index) => {
      input.value = values[index] ?? '';
      input.dispatchEvent(new Event('input'));
    });
    root()
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    TestBed.inject(Session).signIn(aUser({ username: 'zz-sam' }));
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PasswordCard);
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('tells a password manager which field is which', () => {
    expect(fields().map((input) => input.autocomplete)).toEqual([
      'current-password',
      'new-password',
      'new-password',
    ]);
  });

  it('sends the two passwords, empties the fields and says that other sessions ended', async () => {
    await submit(NOW, NEW, NEW);
    const put = http.expectOne({ method: 'PUT', url: URL });
    expect(put.request.body).toEqual({ currentPassword: NOW, newPassword: NEW });
    put.flush(null, { status: 204, statusText: 'No Content' });

    await settled(() => expect(status()).toContain('other sessions have ended'));
    expect(fields().map((input) => input.value)).toEqual(['', '', '']);
    expect(text()).not.toContain('Enter your current password.');
  });

  it.each([
    { name: '11 characters', values: ['x'.repeat(11), 'x'.repeat(11)], shown: 'at least 12' },
    { name: '257 characters', values: ['x'.repeat(257), 'x'.repeat(257)], shown: 'at most 256' },
    { name: 'two different passwords', values: [NEW, `${NEW}!`], shown: 'are not the same' },
  ])('sends nothing for $name', async ({ values, shown }) => {
    await submit(NOW, values[0]!, values[1]!);

    http.expectNone(URL);
    expect(text()).toContain(shown);
  });

  it('takes exactly 12 characters', async () => {
    await submit(NOW, 'x'.repeat(12), 'x'.repeat(12));

    http.expectOne(URL).flush(null);
    await settled(() => expect(status()).not.toBe(''));
  });

  it('asks for the current password', async () => {
    await submit('', NEW, NEW);

    http.expectNone(URL);
    expect(text()).toContain('Enter your current password.');
  });

  it('shows a wrong current password, empties the fields and keeps the user signed in', async () => {
    await submit('ZZ-wrong', NEW, NEW);
    http.expectOne(URL).flush(
      {
        error: {
          code: 'invalid_credentials',
          message: 'ZZ-server words',
          reason: 'current_password_wrong',
        },
      },
      { status: 401, statusText: 'Unauthorized' },
    );

    await settled(() => expect(alert()).toContain('The current password is wrong.'));
    expect(fields().map((input) => input.value)).toEqual(['', '', '']);
    expect(TestBed.inject(Session).state().kind).toBe('signed-in');
  });

  it('shows Ukrainian texts, the errors too', async () => {
    TestBed.inject(I18n).setLang('uk');
    await submit('', 'x', 'y');

    expect(root().querySelectorAll('mat-error')).toHaveLength(3);
    expectNoEnglish(root());
  });
});
