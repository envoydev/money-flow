import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { aRecord } from '../../../testing/api-fixtures';
import { NewRecord } from '../../core/api/api-types';
import { RecordsApi } from './records-api';

describe('RecordsApi', () => {
  let api: RecordsApi;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(RecordsApi);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('lists the first page with limit 50 only', async () => {
    const result = api.list(undefined);
    const req = httpMock.expectOne((r) => r.url === '/api/records');
    expect(req.request.method).toBe('GET');
    expect(req.request.params.keys()).toEqual(['limit']);
    expect(req.request.params.get('limit')).toBe('50');
    req.flush({ items: [aRecord()], nextCursor: 'c1' });
    expect((await result).nextCursor).toBe('c1');
  });

  it('sends the cursor on later pages', async () => {
    const result = api.list('c1');
    const req = httpMock.expectOne((r) => r.url === '/api/records');
    expect(req.request.params.toString()).toBe('limit=50&cursor=c1');
    req.flush({ items: [], nextCursor: null });
    expect(await result).toEqual({ items: [], nextCursor: null });
  });

  it('sends the month with the limit and the cursor', async () => {
    const result = api.list('c1', '2026-03');
    const req = httpMock.expectOne((r) => r.url === '/api/records');
    expect(req.request.params.toString()).toBe('limit=50&cursor=c1&month=2026-03');
    req.flush({ items: [], nextCursor: null });
    await result;
  });

  it('creates a record and returns the 201 body', async () => {
    const input: NewRecord = {
      occurredOn: '2026-12-01',
      amountMinor: 1250,
      currency: 'USD',
      direction: 'spend',
      label: 'Coffee',
    };
    const created = aRecord({ ...input });
    const result = api.create(input);
    const req = httpMock.expectOne('/api/records');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(input);
    req.flush(created, { status: 201, statusText: 'Created' });
    expect(await result).toEqual(created);
  });

  it('omits an empty label from the body', async () => {
    const result = api.create({
      occurredOn: '2026-12-01',
      amountMinor: 5,
      currency: 'USD',
      direction: 'income',
      label: '   ',
    });
    const req = httpMock.expectOne('/api/records');
    expect(Object.keys(req.request.body as object)).not.toContain('label');
    req.flush(aRecord(), { status: 201, statusText: 'Created' });
    await result;
  });

  it('deletes by id and resolves on 204', async () => {
    const result = api.remove(7);
    const req = httpMock.expectOne('/api/records/7');
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });
    await expect(result).resolves.toBeUndefined();
  });

  it('rejects with an ApiProblem on 400', async () => {
    const result = api.remove(7);
    httpMock
      .expectOne('/api/records/7')
      .flush(
        { error: { code: 'validation_failed', message: 'bad id' } },
        { status: 400, statusText: 'Bad Request' },
      );
    await expect(result).rejects.toEqual({ code: 'validation_failed', message: 'bad id' });
  });

  it('rejects with unauthenticated on 401', async () => {
    const result = api.list(undefined);
    httpMock
      .expectOne((r) => r.url === '/api/records')
      .flush(
        { error: { code: 'unauthenticated', message: 'sign in' } },
        { status: 401, statusText: 'Unauthorized' },
      );
    await expect(result).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('rejects with network on status 0', async () => {
    const result = api.list(undefined);
    httpMock.expectOne((r) => r.url === '/api/records').error(new ProgressEvent('error'));
    await expect(result).rejects.toMatchObject({ code: 'network' });
  });
});
