import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { aStorage, CURRENCIES } from '../../../testing/api-fixtures';
import { exponentsOf, ReferenceApi, storageNamesOf } from './reference-api';

describe('ReferenceApi', () => {
  let api: ReferenceApi;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(ReferenceApi);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('reads the currencies and the storages', async () => {
    const currencies = api.currencies();
    const storages = api.storages();

    httpMock.expectOne('/api/currencies').flush({ items: CURRENCIES });
    httpMock.expectOne('/api/storages').flush({ items: [aStorage({ id: 3, name: 'Vault' })] });
    expect((await currencies).items).toHaveLength(4);
    expect((await storages).items[0]?.name).toBe('Vault');
  });
});

describe('the reference maps', () => {
  it('maps a currency code to its exponent and a storage id to its name', () => {
    expect(exponentsOf(CURRENCIES).get('JPY')).toBe(0);
    expect(storageNamesOf([aStorage({ id: 3, name: 'Vault' })]).get(3)).toBe('Vault');
  });
});
