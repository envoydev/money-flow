import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES, aRecord } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { HistoryPage } from './history-page';

describe('HistoryPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const getOne = (url: string) =>
    http.expectOne((req) => req.method === 'GET' && req.urlWithParams === url);

  async function answer(url: string, body: unknown): Promise<void> {
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return getOne(url);
    });
    request.flush(body as object);
  }

  async function settle(): Promise<void> {
    await harness.fixture.whenStable();
    TestBed.tick();
    harness.fixture.detectChanges();
  }

  async function open(url: string, records = '/api/records?limit=50'): Promise<void> {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, HistoryPage);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: [] });
    await answer('/api/names', { blocks: ['daily', 'ZZ-trip'], labels: [] });
    await answer(records, {
      items: [aRecord({ id: 1, periodStart: '2026-10-16', periodEnd: '2026-11-15' })],
      nextCursor: 'c1',
    });
    await settle();
  }

  const select = (): HTMLSelectElement => {
    const found = root().querySelector<HTMLSelectElement>('select#history-category');
    if (!found) throw new Error('no category filter');
    return found;
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'history', component: HistoryPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('lists every record with no period filter, with its period name', async () => {
    await open('/history');

    expect(root().querySelectorAll('app-record-list tbody tr')).toHaveLength(1);
    expect(root().querySelector('.period')?.textContent.trim()).toBe('October 2026');
  });

  it('sends the cursor on Show more', async () => {
    await open('/history');
    root().querySelector<HTMLButtonElement>('button.show-more')?.click();
    await answer('/api/records?limit=50&cursor=c1', {
      items: [aRecord({ id: 2 })],
      nextCursor: null,
    });
    await settle();

    expect(root().querySelectorAll('app-record-list tbody tr')).toHaveLength(2);
  });

  it('offers every category in the filter row, with all categories first', async () => {
    await open('/history');

    expect([...select().options].map((o) => o.textContent.trim())).toEqual([
      'All categories',
      'Daily',
      'ZZ-trip',
      'No category',
    ]);
    expect(select().value).toBe('');
  });

  it('lists only the category of ?category and keeps it selected', async () => {
    await open('/history?category=ZZ-trip', '/api/records?category=ZZ-trip&limit=50');

    expect(select().value).toBe('ZZ-trip');
  });

  it('moves to the chosen category through the address', async () => {
    await open('/history');
    select().value = 'daily';
    select().dispatchEvent(new Event('change'));

    await answer('/api/records?category=daily&limit=50', { items: [], nextCursor: null });
    await settle();
    expect(TestBed.inject(Router).url).toBe('/history?category=daily');
  });

  it('speaks only Ukrainian in uk mode', async () => {
    TestBed.inject(I18n).setLang('uk');
    await open('/history');

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Історія');
    expectNoEnglish(root(), ['ZZ-trip']);
  });
});
