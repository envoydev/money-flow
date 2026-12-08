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

  it('lists one block of one period, 50 at a time', async () => {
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
