import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, resource, type Signal } from '@angular/core';
import { sendApi } from './api-error';
import { Currency, CurrencyList, Storage, StorageList } from './api-types';

@Injectable({ providedIn: 'root' })
export class ReferenceApi {
  readonly #http = inject(HttpClient);

  currencies(): Promise<CurrencyList> {
    return sendApi(this.#http.get<CurrencyList>('/api/currencies'));
  }

  storages(): Promise<StorageList> {
    return sendApi(this.#http.get<StorageList>('/api/storages'));
  }
}

export function exponentsOf(currencies: readonly Currency[]): Map<string, number> {
  return new Map(currencies.map((currency) => [currency.code, currency.exponent]));
}

export function storageNamesOf(storages: readonly Storage[]): Map<number, string> {
  return new Map(storages.map((storage) => [storage.id, storage.name]));
}

export interface MoneyNames {
  readonly exponents: Signal<ReadonlyMap<string, number>>;
  readonly storageNames: Signal<ReadonlyMap<number, string>>;
}

/** The currency exponents and storage names every page that shows money needs. */
export function injectMoneyNames(): MoneyNames {
  const api = inject(ReferenceApi);
  const currencies = resource({ loader: () => api.currencies() });
  const storages = resource({ loader: () => api.storages() });
  return {
    exponents: computed(() => exponentsOf(currencies.hasValue() ? currencies.value().items : [])),
    storageNames: computed(() => storageNamesOf(storages.hasValue() ? storages.value().items : [])),
  };
}
