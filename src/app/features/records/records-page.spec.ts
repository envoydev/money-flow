import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { problemText } from '../../core/api/api-error';
import type { MoneyRecord, RecordPage } from '../../core/api/api-types';
import { CURRENCIES, aRecord } from '../../../testing/api-fixtures';
import { RecordForm } from './record-form';
import { RecordList } from './record-list';
import { RecordsPage } from './records-page';

const FIRST_PAGE_URL = '/api/records?limit=50';

describe('RecordsPage', () => {
  let fixture: ComponentFixture<RecordsPage>;
  let http: HttpTestingController;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const text = (): string => root().textContent;
  const button = (name: RegExp): HTMLButtonElement => {
    const found = Array.from(root().querySelectorAll('button')).find((candidate) =>
      name.test(candidate.textContent),
    );
    if (!found) throw new Error(`no button matching ${name}`);
    return found;
  };

  const expectFirstPage = () =>
    http.expectOne((req) => req.method === 'GET' && req.urlWithParams === FIRST_PAGE_URL);

  async function settle(): Promise<void> {
    await fixture.whenStable();
    TestBed.tick();
  }

  async function flushReload(next: RecordPage): Promise<void> {
    await vi.waitFor(() => {
      TestBed.tick();
      expectFirstPage().flush(next);
    });
    await settle();
  }

  async function load(page: RecordPage): Promise<void> {
    fixture = TestBed.createComponent(RecordsPage);
    fixture.detectChanges();
    http.expectOne('/api/currencies').flush({ items: CURRENCIES });
    expectFirstPage().flush(page);
    await settle();
  }

  const page = (items: MoneyRecord[], nextCursor: string | null = null): RecordPage => ({
    items,
    nextCursor,
  });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('renders the rows once currencies and the first page arrive', async () => {
    await load(page([aRecord({ id: 1, label: 'Coffee' }), aRecord({ id: 2, label: 'Rent' })]));
    expect(root().querySelectorAll('app-record-list li')).toHaveLength(2);
    expect(text()).toContain('Coffee');
    expect(root().querySelector('app-record-form')).not.toBeNull();
  });

  it('shows the empty state when there are no records', async () => {
    await load(page([]));
    expect(text()).toContain('No records yet - add one above.');
  });

  it('shows an alert when the first page fails', async () => {
    fixture = TestBed.createComponent(RecordsPage);
    fixture.detectChanges();
    http.expectOne('/api/currencies').flush({ items: CURRENCIES });
    expectFirstPage().flush(
      { error: { code: 'rate_limited', message: 'x' } },
      { status: 429, statusText: 'Too Many Requests' },
    );
    await settle();
    expect(root().querySelector('[role="alert"]')?.textContent).toContain(
      problemText('rate_limited'),
    );
  });

  it('shows the network text when the first page cannot be reached', async () => {
    fixture = TestBed.createComponent(RecordsPage);
    fixture.detectChanges();
    http.expectOne('/api/currencies').flush({ items: CURRENCIES });
    expectFirstPage().error(new ProgressEvent('error'));
    await settle();
    expect(root().querySelector('[role="alert"]')?.textContent).toContain(problemText('network'));
  });

  it('offers Load more only when a cursor exists, and appends the next page', async () => {
    await load(page([aRecord({ id: 1, label: 'Coffee' })], 'c1'));
    button(/Load more/).click();
    const next = http.expectOne('/api/records?limit=50&cursor=c1');
    next.flush(page([aRecord({ id: 2, label: 'Rent' })]));
    await settle();
    expect(root().querySelectorAll('app-record-list li')).toHaveLength(2);
    expect(text()).not.toContain('Load more');
  });

  it('sends DELETE on confirm, then fetches a fresh first page and says so', async () => {
    await load(page([aRecord({ id: 7, label: 'Coffee' })]));
    const list = fixture.debugElement.query(By.directive(RecordList)).componentInstance;
    (list as RecordList).deleteConfirmed.emit(7);
    const del = http.expectOne('/api/records/7');
    expect(del.request.method).toBe('DELETE');
    del.flush(null, { status: 204, statusText: 'No Content' });
    await flushReload(page([]));
    expect(root().querySelector('[role="status"]')?.textContent).toContain('deleted');
    expect(text()).toContain('No records yet');
  });

  it('moves focus to the History heading when a delete is confirmed', async () => {
    await load(page([aRecord({ id: 7 })]));
    const list = fixture.debugElement.query(By.directive(RecordList)).componentInstance;
    (list as RecordList).deleteConfirmed.emit(7);
    expect(document.activeElement?.id).toBe('history-heading');
    http.expectOne('/api/records/7').flush(null, { status: 204, statusText: 'No Content' });
    await flushReload(page([]));
    expect(document.activeElement?.id).toBe('history-heading');
  });

  it('treats a 404 on delete as already gone and reloads', async () => {
    await load(page([aRecord({ id: 7 })]));
    const list = fixture.debugElement.query(By.directive(RecordList)).componentInstance;
    (list as RecordList).deleteConfirmed.emit(7);
    http
      .expectOne('/api/records/7')
      .flush(
        { error: { code: 'not_found', message: 'x' } },
        { status: 404, statusText: 'Not Found' },
      );
    await flushReload(page([]));
    expect(root().querySelector('[role="alert"]')).toBeNull();
  });

  it('shows an alert and does not reload when delete fails otherwise', async () => {
    await load(page([aRecord({ id: 7 })]));
    const list = fixture.debugElement.query(By.directive(RecordList)).componentInstance;
    (list as RecordList).deleteConfirmed.emit(7);
    http
      .expectOne('/api/records/7')
      .flush(
        { error: { code: 'internal', message: 'x' } },
        { status: 500, statusText: 'Server Error' },
      );
    await settle();
    expect(root().querySelector('[role="alert"]')?.textContent).toContain('Something went wrong');
  });

  it('fetches a fresh first page after a record is created', async () => {
    await load(page([aRecord({ id: 1 })]));
    const form = fixture.debugElement.query(By.directive(RecordForm)).componentInstance;
    (form as RecordForm).created.emit(aRecord({ id: 2 }));
    await flushReload(page([aRecord({ id: 2 }), aRecord({ id: 1 })]));
    expect(root().querySelectorAll('app-record-list li')).toHaveLength(2);
    expect(root().querySelector('[role="status"]')?.textContent).toContain('added');
  });

  it('fetches a fresh first page when the form asks for a reload', async () => {
    await load(page([aRecord({ id: 1 })]));
    const form = fixture.debugElement.query(By.directive(RecordForm)).componentInstance;
    (form as RecordForm).reloadRequested.emit();
    await flushReload(page([aRecord({ id: 1 }), aRecord({ id: 2 })]));
    expect(root().querySelectorAll('app-record-list li')).toHaveLength(2);
  });
});
