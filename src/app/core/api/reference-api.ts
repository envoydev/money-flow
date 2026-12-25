import { HttpClient } from '@angular/common/http';
import {
  Injectable,
  computed,
  inject,
  resource,
  type ResourceRef,
  type Signal,
} from '@angular/core';
import { sendApi } from './api-error';
import { Currency, CurrencyList, Storage, StorageList } from './api-types';
import { STORAGES_URL } from './storages-api';

@Injectable({ providedIn: 'root' })
export class ReferenceApi {
  readonly #http = inject(HttpClient);

  currencies(): Promise<CurrencyList> {
    return sendApi(this.#http.get<CurrencyList>('/api/currencies'));
  }

  /** With `today`, a record of a later day does not move a balance yet. */
  storages(today?: string): Promise<StorageList> {
    const params = today === undefined ? {} : { today };
    return sendApi(this.#http.get<StorageList>(STORAGES_URL, { params }));
  }
}

export const DEFAULT_CURRENCY = 'UAH';

/** The currency a form starts with. */
export function defaultCurrency(codes: readonly string[]): string {
  return codes.includes(DEFAULT_CURRENCY) ? DEFAULT_CURRENCY : (codes[0] ?? '');
}

export function exponentOf(currencies: readonly Currency[], code: string): number | undefined {
  return currencies.find((currency) => currency.code === code)?.exponent;
}

export function exponentsOf(currencies: readonly Currency[]): Map<string, number> {
  return new Map(currencies.map((currency) => [currency.code, currency.exponent]));
}

export function storageNamesOf(storages: readonly Storage[]): Map<number, string> {
  return new Map(storages.map((storage) => [storage.id, storage.name]));
}

export interface CurrencyNames {
  readonly currencies: ResourceRef<CurrencyList | undefined>;
  readonly exponents: Signal<ReadonlyMap<string, number>>;
}

export interface MoneyNames extends CurrencyNames {
  readonly storages: ResourceRef<StorageList | undefined>;
  readonly storageNames: Signal<ReadonlyMap<number, string>>;
}

/** What a page that shows money and names no account needs. */
export function injectCurrencies(): CurrencyNames {
  const api = inject(ReferenceApi);
  const currencies = resource({ loader: () => api.currencies() });
  return {
    currencies,
    exponents: computed(() => exponentsOf(currencies.hasValue() ? currencies.value().items : [])),
  };
}

/** The currency exponents and storage names of a page that names accounts. */
export function injectMoneyNames(): MoneyNames {
  const api = inject(ReferenceApi);
  const storages = resource({ loader: () => api.storages() });
  return {
    ...injectCurrencies(),
    storages,
    storageNames: computed(() => storageNamesOf(storages.hasValue() ? storages.value().items : [])),
  };
}
