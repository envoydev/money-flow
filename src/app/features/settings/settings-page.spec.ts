import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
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

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    await vi.waitFor(() => {
      TestBed.tick();
      http.expectOne('/api/settings').flush({ periodStartDay: 16 });
    });
    await settle();
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('loads the start day into a select of days 1 to 28', () => {
    expect(select().value).toBe('16');
    expect(select().options).toHaveLength(28);
    expect(root().querySelector('label')?.textContent).toContain('A period starts on day');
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
    expectNoEnglish(root());

    await choose('1');
    await submit();
    http.expectOne('/api/settings').flush({ periodStartDay: 1, recordsMoved: 3 });

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(status()).toBe('Збережено. Записів перенесено в новий період: 3.');
    });
    expectNoEnglish(root());
  });
});
