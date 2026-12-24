import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { aUser } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import type { EmailState } from '../../core/api/api-types';
import { authInterceptor } from '../../core/auth/auth-interceptor';
import { Session } from '../../core/auth/session';
import { I18n } from '../../core/i18n/i18n';
import { EmailCard } from './email-card';

const URL = '/api/account/email';
const EMAIL = 'zz-a@example.test';
const OTHER = 'zz-b@example.test';
const READY = { ready: true, missingKeys: [] };
const NONE: EmailState = { email: null, waitingEmail: null, mail: READY };

describe('EmailCard', () => {
  let fixture: ComponentFixture<EmailCard>;
  let http: HttpTestingController;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (): string => root().textContent.replace(/\s+/g, ' ').trim();
  const field = (id: string): HTMLInputElement => {
    const found = root().querySelector<HTMLInputElement>(`#${id}`);
    if (!found) throw new Error(`no field ${id}`);
    return found;
  };
  const button = (name: string): HTMLButtonElement | undefined =>
    [...root().querySelectorAll('button')].find((found) => found.textContent.trim() === name);
  const alert = (): string => root().querySelector('[role="alert"]')?.textContent.trim() ?? '';
  const status = (): string => root().querySelector('[role="status"]')?.textContent.trim() ?? '';

  async function settled(check: () => void): Promise<void> {
    await vi.waitFor(() => {
      fixture.detectChanges();
      check();
    });
  }

  async function show(state: EmailState): Promise<void> {
    http.expectOne({ method: 'GET', url: URL }).flush(state);
    await settled(() => expect(root().querySelector('.loading')).toBeNull());
  }

  function type(id: string, value: string): void {
    field(id).value = value;
    field(id).dispatchEvent(new Event('input'));
  }

  async function save(email: string, password: string): Promise<void> {
    type('account-email', email);
    type('account-email-password', password);
    root()
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const refuse = (status: number, code: string, reason: string) =>
    http
      .expectOne({ method: 'PUT', url: URL })
      .flush(
        { error: { code, message: 'ZZ-server words', reason } },
        { status, statusText: 'Refused' },
      );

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
    fixture = TestBed.createComponent(EmailCard);
    document.body.appendChild(root());
    fixture.detectChanges();
  });

  afterEach(() => {
    root().remove();
    http.verify();
    localStorage.clear();
  });

  it('reads the email again after a failed read', async () => {
    http.expectOne(URL).error(new ProgressEvent('error'));
    await settled(() => expect(button('Try again')).toBeDefined());

    button('Try again')!.click();
    fixture.detectChanges();
    await show(NONE);

    await settled(() => expect(text()).toContain('No email yet'));
    expect(alert()).toBe('');
  });

  it('names the missing keys and shows no form when mail is not set up', async () => {
    await show({ ...NONE, mail: { ready: false, missingKeys: ['SMTP_HOST', 'APP_URL'] } });

    expect(text()).toContain('SMTP_HOST, APP_URL');
    expect(root().querySelector('form')).toBeNull();
    expect(button('Remove email')).toBeUndefined();
  });

  it('lets a saved email be removed when mail is not set up', async () => {
    await show({ ...NONE, email: EMAIL, mail: { ready: false, missingKeys: ['SMTP_HOST'] } });

    button('Remove email')!.click();
    http.expectOne({ method: 'DELETE', url: URL }).flush(null);
    await settled(() => expect(text()).not.toContain(EMAIL));

    expect(document.activeElement?.id).toBe('email-title');
  });

  it('sends the trimmed address, the password and the language, then waits for the link', async () => {
    await show(NONE);
    await save(` ${EMAIL} `, 'ZZ-now');

    const put = http.expectOne({ method: 'PUT', url: URL });
    expect(put.request.body).toEqual({ email: EMAIL, currentPassword: 'ZZ-now', language: 'en' });
    put.flush({ ...NONE, waitingEmail: EMAIL, link: 'sent' });

    await settled(() => expect(status()).toContain('sent a link'));
    expect(text()).toContain(`Not confirmed yet: ${EMAIL}`);
    expect(text()).toContain('24 hours');
    expect(text()).toContain('save the same address again');
    expect([field('account-email').value, field('account-email-password').value]).toEqual(['', '']);
    expect(alert()).toBe('');
  });

  it('shows the confirmed email beside a new one that waits', async () => {
    await show({ ...NONE, email: EMAIL, waitingEmail: OTHER });

    expect(text()).toContain(`Your email: ${EMAIL}`);
    expect(text()).toContain(`Not confirmed yet: ${OTHER}`);
  });

  it('says that the address is confirmed already when no link is needed', async () => {
    await show({ ...NONE, email: EMAIL });
    await save(EMAIL, 'ZZ-now');
    http
      .expectOne({ method: 'PUT', url: URL })
      .flush({ ...NONE, email: EMAIL, link: 'not_needed' });

    await settled(() => expect(status()).toContain('confirmed already'));
    expect(text()).not.toContain('Not confirmed yet');
  });

  it('shows an alert when the address is saved but the link could not be sent', async () => {
    await show(NONE);
    await save(EMAIL, 'ZZ-now');
    http
      .expectOne({ method: 'PUT', url: URL })
      .flush({ ...NONE, waitingEmail: EMAIL, link: 'failed' });

    await settled(() => expect(alert()).toContain('could not be sent'));
    expect(status()).toBe('');
  });

  it('sends nothing without an address or a password', async () => {
    await show(NONE);
    await save(' ', '');

    http.expectNone({ method: 'PUT', url: URL });
    expect(text()).toContain('Enter your email.');
    expect(text()).toContain('Enter your current password.');
  });

  it('keeps the address and the session after a wrong password, and empties the password', async () => {
    await show(NONE);
    await save(EMAIL, 'ZZ-wrong');
    refuse(401, 'invalid_credentials', 'current_password_wrong');

    await settled(() => expect(alert()).toContain('The current password is wrong.'));
    expect(field('account-email').value).toBe(EMAIL);
    expect(field('account-email-password').value).toBe('');
    expect(text()).not.toContain('Enter your current password.');
    expect(TestBed.inject(Session).state().kind).toBe('signed-in');
  });

  it('shows its own text for an address of another user', async () => {
    await show(NONE);
    await save(EMAIL, 'ZZ-now');
    refuse(409, 'conflict', 'email_taken');

    await settled(() => expect(alert()).toContain('This email belongs to another user.'));
  });

  it('removes the email and puts the focus on the email field', async () => {
    await show({ ...NONE, email: EMAIL, waitingEmail: OTHER });
    button('Remove email')!.focus();
    button('Remove email')!.click();
    http.expectOne({ method: 'DELETE', url: URL }).flush(null);

    await settled(() => expect(text()).toContain('No email yet'));
    expect(status()).toContain('removed');
    expect(document.activeElement?.id).toBe('account-email');
  });

  it('keeps the email when the removal fails', async () => {
    await show({ ...NONE, email: EMAIL });
    button('Remove email')!.click();
    http.expectOne({ method: 'DELETE', url: URL }).error(new ProgressEvent('error'));

    await settled(() => expect(alert()).toContain('cannot be reached'));
    expect(text()).toContain(EMAIL);
  });

  it('shows Ukrainian texts, and asks for a Ukrainian mail', async () => {
    TestBed.inject(I18n).setLang('uk');
    await show({ ...NONE, email: EMAIL, waitingEmail: OTHER });
    expectNoEnglish(root(), [EMAIL, OTHER]);

    await save(OTHER, 'ZZ-now');
    const put = http.expectOne({ method: 'PUT', url: URL });
    expect(put.request.body).toMatchObject({ language: 'uk' });
    put.flush({
      ...NONE,
      waitingEmail: OTHER,
      mail: { ready: false, missingKeys: ['SMTP_HOST'] },
      link: 'failed',
    });
    await settled(() => expect(text()).toContain('SMTP_HOST'));
    expectNoEnglish(root(), [OTHER, 'SMTP_HOST']);
  });
});
