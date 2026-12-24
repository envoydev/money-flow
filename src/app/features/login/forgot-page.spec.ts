import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { expectNoEnglish } from '../../../testing/no-english';
import { RoutedPage } from '../../../testing/routed-page';
import { I18n } from '../../core/i18n/i18n';

const URL = '/api/auth/password/forgot';
const ANSWER = 'If this email is confirmed in Money Flow, a link is on its way.';

describe('ForgotPage', () => {
  let page: RoutedPage;

  afterEach(() => page.close());

  it('opens from the login page', async () => {
    page = await RoutedPage.open('/login', false);

    page.link('Forgot password?')!.click();

    await page.settled(() => {
      expect(page.root.querySelector('h1')?.textContent.trim()).toBe('Forgot password');
    });
    expect(TestBed.inject(Router).url).toBe('/forgot-password');
  });

  it('offers no way to the login page to a signed-in user, who would land on Home', async () => {
    page = await RoutedPage.open('/forgot-password', true);

    expect(page.root.querySelector('h1')?.textContent.trim()).toBe('Forgot password');
    expect(page.link('Back to log in')).toBeUndefined();
  });

  it('sends the trimmed email and the language, then shows the one answer for every address', async () => {
    page = await RoutedPage.open('/forgot-password', false);
    await page.submit(' zz@example.test ');

    const request = page.http.expectOne({ method: 'POST', url: URL });
    expect(request.request.body).toEqual({ email: 'zz@example.test', language: 'en' });
    request.flush(null, { status: 202, statusText: 'Accepted' });

    await page.settled(() => expect(page.status).toContain(ANSWER));
    expect(page.status).toContain('30 minutes');
    expect(page.text).not.toContain('zz@example.test');
    expect(page.root.querySelector('input')?.value).toBe('');
    expect(page.alert).toBe('');
  });

  it('sends nothing for an empty field', async () => {
    page = await RoutedPage.open('/forgot-password', false);
    await page.submit('  ');

    page.http.expectNone(URL);
    expect(page.alert).toContain('Enter your email.');
  });

  it('says that mail is not set up, and names no key to a signed-out reader', async () => {
    page = await RoutedPage.open('/forgot-password', false);
    await page.submit('zz@example.test');
    page.refuse(page.http.expectOne(URL), 409, 'conflict', 'email_not_set_up');

    await page.settled(() => expect(page.alert).toContain('Email is not set up on the server'));
    expect(page.status).toBe('');
  });

  it('asks to wait after too many tries', async () => {
    page = await RoutedPage.open('/forgot-password', false);
    await page.submit('zz@example.test');
    page.refuse(page.http.expectOne(URL), 429, 'rate_limited');

    await page.settled(() => expect(page.alert).toContain('Too many attempts.'));
  });

  it('leads back to the login', async () => {
    page = await RoutedPage.open('/forgot-password', false);

    expect(page.link('Back to log in')?.getAttribute('href')).toBe('/login');
  });

  it('speaks only Ukrainian in uk mode, the answer included, and asks for a Ukrainian mail', async () => {
    page = await RoutedPage.open('/forgot-password', false);
    TestBed.inject(I18n).setLang('uk');
    await page.submit('');
    expectNoEnglish(page.root);

    await page.submit('zz@example.test');
    const request = page.http.expectOne(URL);
    expect(request.request.body).toMatchObject({ language: 'uk' });
    request.flush(null, { status: 202, statusText: 'Accepted' });
    await page.settled(() => expect(page.status).toContain('30 хвилин'));
    expectNoEnglish(page.root);
  });
});
