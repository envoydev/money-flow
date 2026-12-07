import { Component } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { MatInputHarness } from '@angular/material/input/testing';
import { Router, provideRouter } from '@angular/router';
import { problemText } from '../../core/api/api-error';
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
        ]),
      ],
    });
    httpMock = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    await router.navigateByUrl('/login');
    fixture = TestBed.createComponent(LoginPage);
    host = fixture.nativeElement;
    await tick();
  });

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

  it('posts the credentials and disables the button until the response', async () => {
    await fillAndSubmit();
    const request = httpMock.expectOne(LOGIN_URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ username: 'anna', password: 'secret-pass' });
    expect(submitButton().disabled).toBe(true);
    request.flush({ user: { id: 1, username: 'anna', name: 'Anna' } });
    await settled(() => expect(submitButton().disabled).toBe(false));
  });

  it('ends at the root after a successful sign-in', async () => {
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

  it('renders both fields as Material inputs and Sign in as the filled button', async () => {
    const loader = TestbedHarnessEnvironment.loader(fixture);
    expect(await loader.getAllHarnesses(MatInputHarness)).toHaveLength(2);
    const fields = await loader.getAllHarnesses(MatFormFieldHarness);
    expect(await Promise.all(fields.map((field) => field.getAppearance()))).toEqual([
      'outline',
      'outline',
    ]);
    const signIn = await loader.getHarness(MatButtonHarness.with({ text: 'Sign in' }));
    expect(await signIn.getAppearance()).toBe('filled');
  });
});
