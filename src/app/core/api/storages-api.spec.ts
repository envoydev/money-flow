import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { aRecord, aStorage } from '../../../testing/api-fixtures';
import { NewMove } from './api-types';
import { StoragesApi } from './storages-api';

describe('StoragesApi', () => {
  let api: StoragesApi;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(StoragesApi);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('creates a storage with the trimmed name and its openings', async () => {
    const result = api.create({
      name: '  Home vault ',
      kind: 'vault',
      openings: [{ currency: 'USD', amountMinor: 50000 }],
    });
    const req = httpMock.expectOne('/api/storages');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({
      name: 'Home vault',
      kind: 'vault',
      openings: [{ currency: 'USD', amountMinor: 50000 }],
    });
    const created = aStorage({ name: 'Home vault', kind: 'vault' });
    req.flush(created, { status: 201, statusText: 'Created' });
    expect(await result).toEqual(created);
  });

  it('leaves out an empty openings list', async () => {
    const result = api.create({ name: 'Wallet', kind: 'wallet', openings: [] });
    const req = httpMock.expectOne('/api/storages');
    expect(req.request.body).toEqual({ name: 'Wallet', kind: 'wallet' });
    req.flush(aStorage(), { status: 201, statusText: 'Created' });
    await result;
  });

  it('rejects a duplicate name with the conflict problem', async () => {
    const result = api.create({ name: 'Bank', kind: 'bank_account' });
    httpMock
      .expectOne('/api/storages')
      .flush(
        { error: { code: 'conflict', message: 'A storage with this name already exists.' } },
        { status: 409, statusText: 'Conflict' },
      );
    await expect(result).rejects.toEqual({
      code: 'conflict',
      message: 'A storage with this name already exists.',
    });
  });

  it('renames a storage with the trimmed name', async () => {
    const result = api.rename(7, '  Vault ');
    const req = httpMock.expectOne('/api/storages/7');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ name: 'Vault' });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await result;
  });

  it('archives and restores a storage', async () => {
    const archived = api.setArchived(7, true);
    const req = httpMock.expectOne('/api/storages/7');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ archived: true });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await archived;
    const restored = api.setArchived(7, false);
    const second = httpMock.expectOne('/api/storages/7');
    expect(second.request.body).toEqual({ archived: false });
    second.flush(null, { status: 204, statusText: 'No Content' });
    await restored;
  });

  it('sets how much money is on a storage today', async () => {
    const count = { currency: 'UAH', amountMinor: -2500, today: '2026-03-14' };
    const result = api.setBalance(7, count);
    const req = httpMock.expectOne('/api/storages/7/balance');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual(count);
    req.flush(null, { status: 204, statusText: 'No Content' });
    await result;
  });

  it('deletes a storage', async () => {
    const result = api.remove(7);
    const req = httpMock.expectOne('/api/storages/7');
    expect(req.request.method).toBe('DELETE');
    req.flush(null, { status: 204, statusText: 'No Content' });
    await result;
  });

  it('rejects a delete refused while records use the storage with the conflict problem', async () => {
    const result = api.remove(7);
    httpMock.expectOne('/api/storages/7').flush(
      {
        error: {
          code: 'conflict',
          message: 'Records still use this storage. Delete them first.',
        },
      },
      { status: 409, statusText: 'Conflict' },
    );
    await expect(result).rejects.toEqual({
      code: 'conflict',
      message: 'Records still use this storage. Delete them first.',
    });
  });

  it('posts a move and returns both legs', async () => {
    const input: NewMove = {
      occurredOn: '2026-03-14',
      from: { storageId: 1, amountMinor: 1000000, currency: 'UAH' },
      to: { storageId: 2, amountMinor: 24000, currency: 'USD' },
    };
    const result = api.move(input);
    const req = httpMock.expectOne('/api/moves');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(input);
    const move = { id: 7, records: [aRecord({ id: 1 }), aRecord({ id: 2 })] };
    req.flush(move, { status: 201, statusText: 'Created' });
    expect(await result).toEqual(move);
  });

  it('rejects a network failure with the network problem', async () => {
    const result = api.move({
      occurredOn: '2026-03-14',
      from: { storageId: 1, amountMinor: 1, currency: 'UAH' },
      to: { storageId: 2, amountMinor: 1, currency: 'UAH' },
    });
    httpMock.expectOne('/api/moves').error(new ProgressEvent('error'), { status: 0 });
    await expect(result).rejects.toMatchObject({ code: 'network' });
  });
});
