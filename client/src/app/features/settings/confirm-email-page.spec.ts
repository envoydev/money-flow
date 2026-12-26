import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { expectNoEnglish } from '../../../testing/no-english';
import { RoutedPage } from '../../../testing/routed-page';
import { aUser } from '../../../testing/api-fixtures';
import { I18n } from '../../core/i18n/i18n';

const URL = '/api/account/email/confirm';
const LINK = '/confirm-email#ZZ-token';

describe('ConfirmEmailPage', () => {
  let page: RoutedPage;

  afterEach(() => page.close());

  it('sends the token of the link once and says that the email is confirmed', async () => {
    page = await RoutedPage.open(LINK, true);
    const request = page.http.expectOne({ method: 'POST', url: URL });
    expect(request.request.body).toEqual({ token: 'ZZ-token' });
    expect(page.status).toBe('Confirming your email...');
    request.flush(null, { status: 204, statusText: 'No Content' });

    await page.settled(() => expect(page.status).toContain('Your email is confirmed.'));
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/confirm-email'));
    page.http.expectNone(URL);
    expect(page.link('Back to Settings')?.getAttribute('href')).toBe('/settings');
  });

  it('brings a signed-out user back with the whole link after the login', async () => {
    page = await RoutedPage.open(LINK, false);
    expect(TestBed.inject(Router).url).toBe('/login?returnUrl=%2Fconfirm-email%23ZZ-token');
    page.http.expectNone(URL);

    await page.submit('zz-sam', 'ZZ-password');
    page.http.expectOne('/api/auth/login').flush({ user: aUser() });

    const request = await vi.waitFor(() => page.http.expectOne(URL));
    expect(request.request.body).toEqual({ token: 'ZZ-token' });
  });

  it('shows a link that does not work, and takes it out of the address', async () => {
    page = await RoutedPage.open(LINK, true);
    page.refuse(page.http.expectOne(URL), 400, 'validation_failed', 'link_invalid');

    await page.settled(() => expect(page.alert).toContain('another user saved this email'));
    expect(page.status).toBe('');
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/confirm-email'));
  });

  it('shows the same for an address without a token, and sends nothing', async () => {
    page = await RoutedPage.open('/confirm-email', true);

    expect(page.alert).toContain('another user saved this email');
    page.http.expectNone(URL);
  });

  it('tries again when the server could not be reached', async () => {
    page = await RoutedPage.open(LINK, true);
    page.http.expectOne(URL).error(new ProgressEvent('error'));
    await page.settled(() => expect(page.alert).toContain('cannot be reached'));

    const again = page.root.querySelector<HTMLButtonElement>('[role="alert"] button')!;
    again.focus();
    again.click();

    page.http.expectOne(URL).flush(null);
    await page.settled(() => expect(page.status).toContain('Your email is confirmed.'));
    expect(page.alert).toBe('');
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('speaks only Ukrainian in uk mode, a refusal included', async () => {
    page = await RoutedPage.open(LINK, true);
    TestBed.inject(I18n).setLang('uk');
    await page.settled(() => expect(page.status).not.toBe(''));
    expectNoEnglish(page.root);
    page.refuse(page.http.expectOne(URL), 400, 'validation_failed', 'link_invalid');

    await page.settled(() => expect(page.alert).toContain('зберіг інший користувач'));
    expectNoEnglish(page.root);
  });
});
