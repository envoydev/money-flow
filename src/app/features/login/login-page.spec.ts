import { Component } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { MatInputHarness } from '@angular/material/input/testing';
import { Router, provideRouter } from '@angular/router';
import { expectNoEnglish } from '../../../testing/no-english';
import { problemText } from '../../core/api/api-error';
import { I18n } from '../../core/i18n/i18n';
import { LoginPage } from './login-page';

const LOGIN_URL = '/api/auth/login';

@Component({ template: '' })
class Blank {}

describe('LoginPage', () => {
  let fixture: ComponentFixture<LoginPage>;
  let httpMock: HttpTestingController;
  let router: Router;
  let host: HTMLElement;

  async function tick() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function settled(check: () => void) {
    await vi.waitFor(() => {
      fixture.detectChanges();
      check();
    });
  }

  function control(label: string): HTMLInputElement {
    const found = Array.from(host.querySelectorAll('label')).find((l) =>
      l.textContent.trim().startsWith(label),
    );
    const element = host.querySelector<HTMLInputElement>(`#${found?.getAttribute('for')}`);
    if (!element) throw new Error(`no control labelled ${label}`);
    return element;
  }

  async function type(label: string, value: string) {
    const element = control(label);
    element.value = value;
    element.dispatchEvent(new Event('input'));
    element.dispatchEvent(new Event('change'));
    await fixture.whenStable();
  }

  function required<T extends Element>(selector: string): T {
    const found = host.querySelector<T>(selector);
    if (!found) throw new Error(`nothing matches ${selector}`);
    return found;
  }

  async function submit() {
    required('form').dispatchEvent(new Event('submit', { cancelable: true }));
    await tick();
  }

  async function fillAndSubmit() {
    await type('Username', 'anna');
    await type('Password', 'secret-pass');
    await submit();
  }

  const submitButton = () => required<HTMLButtonElement>('button[type="submit"]');
  const alertText = () => host.querySelector('[role="alert"]')?.textContent.trim();

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: '', component: Blank },
          { path: 'login', component: Blank },
          { path: 'storages', component: Blank },
        ]),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    await open('/login');
  });

  async function open(url: string) {
    await router.navigateByUrl(url);
    fixture?.destroy();
    fixture = TestBed.createComponent(LoginPage);
    host = fixture.nativeElement;
    document.body.appendChild(host);
    await tick();
  }

  afterEach(() => host.remove());

  async function logInAndLand() {
    await fillAndSubmit();
    httpMock.expectOne(LOGIN_URL).flush({ user: { id: 1, username: 'anna', name: 'Anna' } });
  }

  afterEach(() => httpMock.verify());

  it('sends no request and shows one form-level alert for an empty submit', async () => {
    await submit();
    httpMock.expectNone(LOGIN_URL);
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(alertText()).toContain('Enter your username and password.');
  });

  it('drops the form-level alert once a valid submit goes out', async () => {
    await submit();
    await fillAndSubmit();
    httpMock.expectOne(LOGIN_URL);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('renders no nested main landmark', () => {
    expect(host.querySelector('main')).toBeNull();
  });

  it('declares the autocomplete hints for password managers', () => {
    expect(control('Username').autocomplete).toBe('username');
    expect(control('Password').autocomplete).toBe('current-password');
  });

  it('posts the credentials and marks the button busy, still focusable, until the response', async () => {
    await fillAndSubmit();
    const request = httpMock.expectOne(LOGIN_URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ username: 'anna', password: 'secret-pass' });
    expect(submitButton().disabled).toBe(false);
    expect(submitButton().getAttribute('aria-disabled')).toBe('true');
    request.flush({ user: { id: 1, username: 'anna', name: 'Anna' } });
    await settled(() => expect(submitButton().getAttribute('aria-disabled')).not.toBe('true'));
  });

  it('keeps focus on the Log in button after a refused login', async () => {
    await type('Username', 'anna');
    await type('Password', 'secret-pass');
    submitButton().focus();
    await submit();
    httpMock
      .expectOne(LOGIN_URL)
      .flush(
        { error: { code: 'invalid_credentials', message: 'x' } },
        { status: 401, statusText: 'Unauthorized' },
      );
    await settled(() => expect(alertText()).toContain(problemText('invalid_credentials')));
    expect(document.activeElement).toBe(submitButton());
    expect(submitButton().getAttribute('aria-disabled')).not.toBe('true');
  });

  it('says the session ended when sent here by an expired session', async () => {
    await open('/login?expired=1&returnUrl=%2Fstorages');
    expect(host.querySelector('[role="status"]')?.textContent.trim()).toBe(
      'Your session ended - log in again.',
    );
  });

  it('says that the new password is set when sent here by the reset page', async () => {
    await open('/login?reset=1');
    expect(host.querySelector('[role="status"]')?.textContent.trim()).toBe(
      'The new password is set. Log in with it.',
    );
  });

  it('shows no session line on a plain visit', () => {
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it('returns to the page the session ended on', async () => {
    await open('/login?expired=1&returnUrl=%2Fstorages');
    await logInAndLand();
    await vi.waitFor(() => expect(router.url).toBe('/storages'));
  });

  it.each(['//evil.example', '/\\evil.example', 'https://evil.example', '/login'])(
    'lands on the root for the unsafe return address %s',
    async (returnUrl) => {
      await open(`/login?returnUrl=${encodeURIComponent(returnUrl)}`);
      await logInAndLand();
      await vi.waitFor(() => expect(router.url).toBe('/'));
    },
  );

  it('ends at the root after a successful log-in', async () => {
    await fillAndSubmit();
    httpMock.expectOne(LOGIN_URL).flush({ user: { id: 1, username: 'anna', name: 'Anna' } });
    await vi.waitFor(() => expect(router.url).toBe('/'));
  });

  it('shows the credentials message, keeps the username and clears the password on a 401', async () => {
    await fillAndSubmit();
    httpMock
      .expectOne(LOGIN_URL)
      .flush(
        { error: { code: 'invalid_credentials', message: 'x' } },
        { status: 401, statusText: 'Unauthorized' },
      );
    await settled(() => expect(alertText()).toContain(problemText('invalid_credentials')));
    expect(control('Username').value).toBe('anna');
    expect(control('Password').value).toBe('');
    expect(router.url).toBe('/login');
  });

  it('shows the wait message on a 429', async () => {
    await fillAndSubmit();
    httpMock
      .expectOne(LOGIN_URL)
      .flush(
        { error: { code: 'rate_limited', message: 'x' } },
        { status: 429, statusText: 'Too Many Requests' },
      );
    await settled(() => expect(alertText()).toContain(problemText('rate_limited')));
  });

  it('shows the connection message when the server cannot be reached', async () => {
    await fillAndSubmit();
    httpMock.expectOne(LOGIN_URL).error(new ProgressEvent('error'));
    await settled(() => expect(alertText()).toContain(problemText('network')));
  });

  it('holds the brand panel with the name and one sentence', () => {
    const panel = required('.brand-panel');
    expect(panel.querySelector('.brand-name')?.textContent.trim()).toBe('Money Flow');
    expect(panel.querySelector('.brand-line')?.textContent.trim()).toBe(
      'Your money in one calm place.',
    );
  });

  it('can press only the language switch, the theme switch, Log in and the password link', () => {
    const pressable = Array.from(host.querySelectorAll('button, a, [role="button"]'));
    expect(pressable).toHaveLength(4);
    expect(host.querySelectorAll('app-language-switch, app-theme-toggle')).toHaveLength(2);
    expect(host.querySelectorAll('input')).toHaveLength(2);
  });

  it('reads Log in in the heading', () => {
    expect(host.querySelector('h1')?.textContent.trim()).toBe('Log in');
  });

  it('renders both fields as Material inputs and Log in as the filled button', async () => {
    const loader = TestbedHarnessEnvironment.loader(fixture);
    expect(await loader.getAllHarnesses(MatInputHarness)).toHaveLength(2);
    const fields = await loader.getAllHarnesses(MatFormFieldHarness);
    expect(await Promise.all(fields.map((field) => field.getAppearance()))).toEqual([
      'outline',
      'outline',
    ]);
    const logIn = await loader.getHarness(MatButtonHarness.with({ text: 'Log in' }));
    expect(await logIn.getAppearance()).toBe('filled');
  });

  it('speaks only Ukrainian in uk mode, the empty-submit alert and a refusal included', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open('/login?expired=1');
    await submit();

    expect(alertText()).toContain('Введіть імʼя користувача й пароль.');
    expectNoEnglish(host);

    await type('Імʼя користувача', 'anna');
    await type('Пароль', 'secret');
    await submit();
    httpMock
      .expectOne(LOGIN_URL)
      .flush(
        { error: { code: 'invalid_credentials', message: 'x' } },
        { status: 401, statusText: 'Unauthorized' },
      );
    await settled(() => expect(alertText()).toContain('Неправильне імʼя користувача або пароль.'));
    expectNoEnglish(host);
    localStorage.clear();
  });
});
