import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { expectNoEnglish } from '../../../testing/no-english';
import { RoutedPage } from '../../../testing/routed-page';
import { I18n } from '../../core/i18n/i18n';

const URL = '/api/auth/password/reset';
const LINK = '/reset-password#ZZ-token';
const NEW = 'ZZ-new-password';

describe('ResetPage', () => {
  let page: RoutedPage;

  afterEach(() => page.close());

  it('sends the token of the link with one password, then leads to the login', async () => {
    page = await RoutedPage.open(LINK, false);
    await page.submit(NEW, NEW);

    const request = page.http.expectOne({ method: 'POST', url: URL });
    expect(request.request.body).toEqual({ token: 'ZZ-token', newPassword: NEW });
    request.flush(null, { status: 204, statusText: 'No Content' });

    await page.settled(() => expect(page.status).toContain('The new password is set.'));
    expect(TestBed.inject(Router).url).toBe('/login?reset=1');
  });

  it('opens signed in too, and leads that user to the login when the session has ended', async () => {
    page = await RoutedPage.open(LINK, true);
    await page.submit(NEW, NEW);
    page.http.expectOne(URL).flush(null);
    await page.answerSession(false);

    await page.settled(() => expect(page.status).toContain('The new password is set.'));
  });

  it('keeps another user signed in, whose session the server did not end', async () => {
    page = await RoutedPage.open(LINK, true);
    await page.submit(NEW, NEW);
    page.http.expectOne(URL).flush(null);
    await page.answerSession(true);

    await page.settled(() => {
      expect(page.status).toContain('The new password is set.');
      expect(document.activeElement?.tagName).toBe('H1');
    });
    expect(page.root.querySelector('form')).toBeNull();
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/reset-password'));
  });

  it.each([
    { name: '11 characters', values: ['x'.repeat(11), 'x'.repeat(11)], shown: 'at least 12' },
    { name: 'two different passwords', values: [NEW, `${NEW}!`], shown: 'are not the same' },
  ])('sends nothing for $name', async ({ values, shown }) => {
    page = await RoutedPage.open(LINK, false);
    await page.submit(...values);

    page.http.expectNone(URL);
    expect(page.text).toContain(shown);
  });

  it('shows a used link, takes its token out of the address and offers a new one', async () => {
    page = await RoutedPage.open(LINK, false);
    await page.submit(NEW, NEW);
    page.refuse(page.http.expectOne(URL), 400, 'validation_failed', 'link_invalid');

    await page.settled(() => expect(page.alert).toContain('This link does not work any more.'));
    expect(page.root.querySelector('form')).toBeNull();
    expect(page.link('Ask for a new link')?.getAttribute('href')).toBe('/forgot-password');
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/reset-password'));
  });

  it('keeps the keyboard on the page, and lets a signed-in user ask for a new link', async () => {
    page = await RoutedPage.open(LINK, true);
    page.root.querySelector<HTMLElement>('button[type="submit"]')!.focus();
    await page.submit(NEW, NEW);
    page.refuse(page.http.expectOne(URL), 400, 'validation_failed', 'link_invalid');
    await page.settled(() => expect(document.activeElement?.tagName).toBe('H1'));

    page.link('Ask for a new link')!.click();

    await page.settled(() => {
      expect(page.root.querySelector('h1')?.textContent.trim()).toBe('Forgot password');
    });
  });

  it('shows the same for an address without a token, and sends nothing', async () => {
    page = await RoutedPage.open('/reset-password', false);

    expect(page.alert).toContain('This link does not work any more.');
    expect(page.root.querySelector('form')).toBeNull();
    page.http.expectNone(URL);
  });

  it('keeps the link for one more try when the server cannot be reached', async () => {
    page = await RoutedPage.open(LINK, false);
    await page.submit(NEW, NEW);
    page.http.expectOne(URL).error(new ProgressEvent('error'));
    await page.settled(() => expect(page.alert).toContain('cannot be reached'));

    await page.submit(NEW, NEW);
    expect(page.http.expectOne(URL).request.body).toMatchObject({ token: 'ZZ-token' });
  });

  it('speaks only Ukrainian in uk mode, the errors included', async () => {
    page = await RoutedPage.open(LINK, false);
    TestBed.inject(I18n).setLang('uk');
    await page.submit('x', 'y');
    expect(page.root.querySelectorAll('mat-error')).toHaveLength(2);
    expectNoEnglish(page.root);

    await page.submit(NEW, NEW);
    page.refuse(page.http.expectOne(URL), 400, 'validation_failed', 'link_invalid');
    await page.settled(() => expect(page.alert).toContain('Це посилання вже не працює.'));
    expectNoEnglish(page.root);
  });
});
