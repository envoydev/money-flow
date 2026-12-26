import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { aRecord } from '../../../testing/api-fixtures';
import { RecordsQuery } from './records-query';

describe('RecordsQuery', () => {
  let api: RecordsQuery;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(RecordsQuery);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('lists one category of one period, 50 at a time', async () => {
    const result = api.listRecords({ period: '2026-11-16', category: 'income' });

    const req = httpMock.expectOne(
      (r) => r.urlWithParams === '/api/records?period=2026-11-16&category=income&limit=50',
    );
    req.flush({ items: [aRecord()], nextCursor: 'c1' });
    expect((await result).nextCursor).toBe('c1');
  });

  it('sends only the limit and the cursor when no filter is set', async () => {
    const result = api.listRecords({ cursor: 'c1' });

    httpMock
      .expectOne((r) => r.urlWithParams === '/api/records?limit=50&cursor=c1')
      .flush({ items: [], nextCursor: null });
    expect(await result).toEqual({ items: [], nextCursor: null });
  });

  it('sends every filter it is given, and one qc for each category', async () => {
    const result = api.listRecords({
      year: 2026,
      label: 'Food',
      account: 3,
      flow: 'withdraw',
      counted: 'yes',
      cameBack: 'no',
      planned: 'no',
      text: 'tea & milk',
      textCategories: ['daily', 'pot:Tea'],
      limit: 5,
    });

    const req = httpMock.expectOne((r) => r.url === '/api/records');
    expect(req.request.params.toString()).toBe(
      'year=2026&label=Food&account=3&flow=withdraw&counted=yes&cameBack=no&planned=no&q=tea%20%26%20milk&qc=daily&qc=pot:Tea&limit=5',
    );
    req.flush({ items: [], nextCursor: null });
    await result;
  });

  it('reads the sums of a filter without a page size', async () => {
    const result = api.summary({ category: 'daily' });

    httpMock
      .expectOne((r) => r.urlWithParams === '/api/records/summary?category=daily')
      .flush({ count: 2, totals: [] });
    expect(await result).toEqual({ count: 2, totals: [] });
  });

  it('reads the sums by label', async () => {
    const line = { label: 'Food', currency: 'UAH', count: 1, spendMinor: 5 };
    const result = api.labelSums({ category: 'daily', year: 2026 });

    httpMock
      .expectOne((r) => r.urlWithParams === '/api/records/labels?year=2026&category=daily')
      .flush({ items: [line] });
    expect(await result).toEqual([line]);
  });

  it('turns an error answer into an API problem', async () => {
    const result = api.listRecords({});

    httpMock
      .expectOne((r) => r.url === '/api/records')
      .flush(
        { error: { code: 'validation_failed', message: 'period must be a real day.' } },
        { status: 400, statusText: 'Bad Request' },
      );
    await expect(result).rejects.toMatchObject({ code: 'validation_failed' });
  });
});
