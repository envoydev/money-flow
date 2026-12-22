import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { aCell, aUser } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { Session } from '../../core/auth/session';
import { SettingsPage } from './settings-page';

describe('SettingsPage', () => {
  let fixture: ComponentFixture<SettingsPage>;
  let http: HttpTestingController;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const select = (): HTMLSelectElement => root().querySelector('select')!;
  const status = (): string => root().querySelector('[role="status"]')?.textContent.trim() ?? '';

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function submit(): Promise<void> {
    root()
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  }

  async function choose(day: string): Promise<void> {
    select().value = day;
    select().dispatchEvent(new Event('input'));
    select().dispatchEvent(new Event('change'));
    await settle();
  }

  async function answer(url: string, body: unknown): Promise<void> {
    const requests = await vi.waitFor(() => {
      TestBed.tick();
      const found = http.match((req) => req.method === 'GET' && req.urlWithParams === url);
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    for (const request of requests) request.flush(body as object);
  }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    TestBed.inject(Session).signIn(aUser({ name: 'ZZ Sam', username: 'zz-sam' }));
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    await answer('/api/settings', { periodStartDay: 16 });
    await answer('/api/unsettled?status=open', {
      items: [aCell({ id: 1 }), aCell({ id: 2 }), aCell({ id: 3 })],
      nextCursor: null,
    });
    await settle();
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('loads the start day into a select of days 1 to 28', () => {
    expect(select().value).toBe('16');
    expect(select().options).toHaveLength(28);
    expect(root().querySelector('label')?.textContent).toContain('A period starts on day');
  });

  it('goes back to the theme of the device after a dark one was chosen', async () => {
    const choices = () => [...root().querySelectorAll<HTMLButtonElement>('.themes button')];
    const pressed = () =>
      choices()
        .filter((choice) => choice.getAttribute('aria-pressed') === 'true')
        .map((choice) => choice.textContent.trim());
    expect(pressed()).toEqual(['As on this device']);

    choices()
      .find((choice) => choice.textContent.trim() === 'Dark')
      ?.click();
    await settle();
    expect(pressed()).toEqual(['Dark']);
    expect(localStorage.getItem('money-flow.theme')).toBe('dark');

    choices()
      .find((choice) => choice.textContent.trim() === 'As on this device')
      ?.click();
    await settle();
    expect(pressed()).toEqual(['As on this device']);
    expect(localStorage.getItem('money-flow.theme')).toBe('system');
  });

  it('shows the user card, the language switch and the theme choice', () => {
    const card = root().querySelector('.profile');
    expect(card?.textContent).toContain('ZZ Sam');
    expect(card?.textContent).toContain('zz-sam');
    expect(root().querySelector('app-language-switch button')).not.toBeNull();
    expect(root().querySelectorAll('.themes button')).toHaveLength(3);
  });

  it('links the three pages and shows the number of open cells on the cells link', () => {
    const link = (href: string): HTMLAnchorElement | null =>
      root().querySelector(`a[href="${href}"]`);
    expect(link('/settings/categories')).not.toBeNull();
    expect(link('/settings/workbook')).not.toBeNull();
    expect(link('/settings/cells')?.textContent).toContain('Sheet cells we could not read');
    expect(link('/settings/cells')?.textContent).toContain('Open: 3');
  });

  it('saves the chosen day and says how many records moved', async () => {
    await choose('1');
    await submit();

    const req = http.expectOne('/api/settings');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ periodStartDay: 1 });
    req.flush({ periodStartDay: 1, recordsMoved: 3 });

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(status()).toBe('Saved. 3 records moved to a new period.');
    });
  });

  it('shows the error message when the save fails', async () => {
    await choose('2');
    await submit();
    http
      .expectOne('/api/settings')
      .flush(
        { error: { code: 'validation_failed', message: 'ZZ-bad day' } },
        { status: 400, statusText: 'Bad Request' },
      );

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root().querySelector('[role="alert"]')?.textContent).toContain('ZZ-bad day');
    });
  });

  it('speaks only Ukrainian in uk mode, the saved line included', async () => {
    TestBed.inject(I18n).setLang('uk');
    await settle();
    expect(root().querySelector('h1')?.textContent.trim()).toBe('Налаштування');
    expectNoEnglish(root(), ['ZZ Sam', 'zz-sam', 'English']);

    await choose('1');
    await submit();
    http.expectOne('/api/settings').flush({ periodStartDay: 1, recordsMoved: 3 });

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(status()).toBe('Збережено. Записів перенесено в новий період: 3.');
    });
    expectNoEnglish(root(), ['ZZ Sam', 'zz-sam', 'English']);
    expect(root().querySelector('a[href="/settings/cells"]')?.textContent).toContain('Відкрито: 3');
  });
});
