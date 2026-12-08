import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { CURRENCIES, aRecord } from '../../../testing/api-fixtures';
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

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'history', component: HistoryPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/history', HistoryPage);
    await answer('/api/currencies', { items: CURRENCIES });
    await answer('/api/storages', { items: [] });
    await answer('/api/records?limit=50', {
      items: [aRecord({ id: 1, periodStart: '2026-10-16', periodEnd: '2026-11-15' })],
      nextCursor: 'c1',
    });
    await settle();
  });

  afterEach(() => http.verify());

  it('lists every record with no period filter, with its period name', () => {
    expect(root().querySelectorAll('app-record-list li')).toHaveLength(1);
    expect(root().querySelector('.period')?.textContent.trim()).toBe('October 2026');
  });

  it('sends the cursor on Show more', async () => {
    root().querySelector<HTMLButtonElement>('button.show-more')?.click();
    await answer('/api/records?limit=50&cursor=c1', {
      items: [aRecord({ id: 2 })],
      nextCursor: null,
    });
    await settle();

    expect(root().querySelectorAll('app-record-list li')).toHaveLength(2);
  });
});
