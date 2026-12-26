import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { aStorage, CURRENCIES } from '../../../testing/api-fixtures';
import {
  defaultCurrency,
  exponentOf,
  exponentsOf,
  injectCurrencies,
  injectMoneyNames,
  ReferenceApi,
  storageNamesOf,
} from './reference-api';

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

  it('reads the storages with their balances of a day', async () => {
    const storages = api.storages('2026-03-14');

    httpMock.expectOne('/api/storages?today=2026-03-14').flush({ items: [aStorage()] });
    expect((await storages).items).toHaveLength(1);
  });

  it('loads only the currencies for a page that names no account', async () => {
    const names = TestBed.runInInjectionContext(() => injectCurrencies());
    TestBed.tick();

    httpMock.expectOne('/api/currencies').flush({ items: CURRENCIES });
    await TestBed.inject(ApplicationRef).whenStable();

    expect(names.exponents().get('JPY')).toBe(0);
  });

  it('keeps a failed currency read as an error that a page can show', async () => {
    const names = TestBed.runInInjectionContext(() => injectMoneyNames());
    TestBed.tick();

    for (const request of httpMock.match('/api/currencies')) {
      request.flush(null, { status: 500, statusText: 'Server Error' });
    }
    httpMock.expectOne('/api/storages').flush({ items: [] });
    await TestBed.inject(ApplicationRef).whenStable();

    expect(names.currencies.error()).toBeDefined();
    expect(names.exponents().size).toBe(0);
  });
});

describe('the reference maps', () => {
  it('maps a currency code to its exponent and a storage id to its name', () => {
    expect(exponentsOf(CURRENCIES).get('JPY')).toBe(0);
    expect(storageNamesOf([aStorage({ id: 3, name: 'Vault' })]).get(3)).toBe('Vault');
  });
});

describe('the currency rules', () => {
  it('offers UAH first when the list has it, else the first currency', () => {
    expect(defaultCurrency(['EUR', 'UAH', 'USD'])).toBe('UAH');
    expect(defaultCurrency(['EUR', 'USD'])).toBe('EUR');
    expect(defaultCurrency([])).toBe('');
  });

  it('reads the exponent of a code, and nothing for a code it does not know', () => {
    expect(exponentOf(CURRENCIES, 'JPY')).toBe(0);
    expect(exponentOf(CURRENCIES, 'UAH')).toBe(2);
    expect(exponentOf(CURRENCIES, 'ZZZ')).toBeUndefined();
  });
});
