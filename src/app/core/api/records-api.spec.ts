import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { aRecord } from '../../../testing/api-fixtures';
import { NewRecord } from './api-types';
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

  it('reads one record by id', async () => {
    const result = api.get(7);
    httpMock.expectOne('/api/records/7').flush(aRecord({ id: 7 }));
    expect((await result).id).toBe(7);
  });

  it('sends a block, labels and counted change with PATCH', async () => {
    const result = api.patch(7, { category: 'ZZ-daily', labels: ['ZZ-food'], counted: false });
    const req = httpMock.expectOne('/api/records/7');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ category: 'ZZ-daily', labels: ['ZZ-food'], counted: false });
    req.flush(aRecord({ id: 7, category: 'ZZ-daily', labels: ['ZZ-food'] }));
    expect((await result).category).toBe('ZZ-daily');
  });

  it('sends the day, amount, note and account of a correction with PATCH', async () => {
    const change = {
      category: null,
      labels: [],
      occurredOn: '2026-12-02',
      amountMinor: 900,
      label: null,
      storageId: 3,
    };
    const result = api.patch(7, change);
    const req = httpMock.expectOne('/api/records/7');
    expect(req.request.body).toEqual(change);
    req.flush(aRecord({ id: 7, amountMinor: 900 }));
    expect((await result).amountMinor).toBe(900);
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
    const result = api.get(7);
    httpMock
      .expectOne('/api/records/7')
      .flush(
        { error: { code: 'unauthenticated', message: 'sign in' } },
        { status: 401, statusText: 'Unauthorized' },
      );
    await expect(result).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('rejects with network on status 0', async () => {
    const result = api.get(7);
    httpMock.expectOne('/api/records/7').error(new ProgressEvent('error'));
    await expect(result).rejects.toMatchObject({ code: 'network' });
  });
});
