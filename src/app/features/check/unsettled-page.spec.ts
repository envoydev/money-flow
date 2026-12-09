import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { aCell } from '../../../testing/api-fixtures';
import { expectNoEnglish } from '../../../testing/no-english';
import { I18n } from '../../core/i18n/i18n';
import { UnsettledPage } from './unsettled-page';

describe('UnsettledPage', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  const root = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const rows = (): HTMLElement[] =>
    Array.from(root().querySelectorAll('table.data-table tbody tr.cell'));
  const button = (name: string): HTMLButtonElement | undefined =>
    Array.from(root().querySelectorAll('button')).find((b) => b.textContent.trim() === name);

  async function answer(url: string, body: unknown, method = 'GET'): Promise<unknown> {
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return http.expectOne((req) => req.method === method && req.urlWithParams === url);
    });
    const sent = request.request.body;
    request.flush(body as object);
    return sent;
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
        provideRouter([{ path: 'unsettled', component: UnsettledPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/unsettled', UnsettledPage);
    await answer('/api/unsettled?status=open', {
      items: [aCell({ id: 4 }), aCell({ id: 5, cell: 'C9' })],
      nextCursor: '5',
    });
    await settle();
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  it('shows each open cell with its workbook, sheet, cell, what was seen and the question', () => {
    expect(rows()).toHaveLength(2);
    const first = rows()[0]?.textContent ?? '';
    for (const part of ['ZZ-november.xlsx', 'ZZ-sheet', 'B7', 'ZZ-seen', 'ZZ-question']) {
      expect(first).toContain(part);
    }
  });

  it('links Make a record to the record page for the cell', () => {
    const link = rows()[0]?.querySelector('a');
    expect(link?.textContent.trim()).toBe('Make a record');
    expect(link?.getAttribute('href')).toBe('/records/new?cell=4');
  });

  it('dismisses a cell as not money, takes it off the open list and can undo it', async () => {
    rows()[0]?.querySelector<HTMLButtonElement>('button')?.click();
    const sent = await answer('/api/unsettled/4', aCell({ id: 4, status: 'dismissed' }), 'PATCH');
    await settle();

    expect(sent).toEqual({ dismissed: true });
    expect(rows()).toHaveLength(1);

    button('Undo')?.click();
    const undone = await answer('/api/unsettled/4', aCell({ id: 4 }), 'PATCH');
    await settle();

    expect(undone).toEqual({ dismissed: false });
    expect(rows()).toHaveLength(2);
  });

  it('sends the cursor on Show more', async () => {
    button('Show more')?.click();
    await answer('/api/unsettled?status=open&cursor=5', {
      items: [aCell({ id: 6 })],
      nextCursor: null,
    });
    await settle();

    expect(rows()).toHaveLength(3);
    expect(button('Show more')).toBeUndefined();
  });

  it('lists the recorded cells with a link to their record', async () => {
    const select = root().querySelector('select')!;
    select.value = 'recorded';
    select.dispatchEvent(new Event('input'));
    select.dispatchEvent(new Event('change'));
    await answer('/api/unsettled?status=recorded', {
      items: [aCell({ id: 7, status: 'recorded', recordId: 30 })],
      nextCursor: null,
    });
    await settle();

    const link = rows()[0]?.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/records/30');
  });

  it('switches to Ukrainian in place', () => {
    TestBed.inject(I18n).setLang('uk');
    TestBed.tick();
    harness.fixture.detectChanges();

    expect(root().querySelector('h1')?.textContent.trim()).toBe('Клітинки до опрацювання');
    expectNoEnglish(root(), ['ZZ-november.xlsx', 'ZZ-sheet', 'ZZ-seen', 'ZZ-question']);
  });

  it('shows a refused dismiss in Ukrainian, never the server text', async () => {
    TestBed.inject(I18n).setLang('uk');
    TestBed.tick();
    harness.fixture.detectChanges();

    rows()[0]?.querySelector<HTMLButtonElement>('button')?.click();
    const request = await vi.waitFor(() => {
      TestBed.tick();
      return http.expectOne((req) => req.method === 'PATCH' && req.url === '/api/unsettled/4');
    });
    request.flush(
      { error: { code: 'conflict', reason: 'cell_has_record', message: 'server words' } },
      { status: 409, statusText: 'Conflict' },
    );
    const alert = (): string => root().querySelector('[role="alert"]')?.textContent ?? '';
    await vi.waitFor(() => {
      harness.fixture.detectChanges();
      expect(alert()).toContain('З цієї клітинки вже створено запис; спочатку видаліть його.');
    });
    expect(alert()).not.toContain('server words');
  });
});
