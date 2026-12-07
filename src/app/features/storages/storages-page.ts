import { httpResource } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { problemText, toApiProblem } from '../../core/api/api-error';
import type { CurrencyList, StorageList } from '../../core/api/api-types';
import { formatMinor } from '../../core/money';
import { MoveForm } from './move-form';
import { StorageForm } from './storage-form';
import { StorageItem, type StorageRow } from './storage-item';
import { STORAGE_KIND_LABELS } from './storage-kinds';
import { STORAGES_URL } from './storages-api';

@Component({
  selector: 'app-storages-page',
  imports: [StorageForm, MoveForm, StorageItem, MatButtonModule],
  templateUrl: './storages-page.html',
  styleUrl: './storages-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StoragesPage {
  protected readonly currencies = httpResource<CurrencyList>(() => '/api/currencies');
  protected readonly storages = httpResource<StorageList>(() => STORAGES_URL);

  protected readonly notice = signal('');

  protected readonly currencyItems = computed(() =>
    this.currencies.hasValue() ? this.currencies.value().items : [],
  );
  protected readonly storageItems = computed(() =>
    this.storages.hasValue() ? this.storages.value().items : [],
  );

  protected readonly rows = computed((): StorageRow[] => {
    const exponents = new Map(this.currencyItems().map((c) => [c.code, c.exponent]));
    return this.storageItems().map((storage) => ({
      id: storage.id,
      name: storage.name,
      kind: STORAGE_KIND_LABELS[storage.kind],
      archived: storage.archived,
      balances: storage.balances.map((b) => ({
        currency: b.currency,
        text: `${formatMinor(b.amountMinor, exponents.get(b.currency) ?? 0)} ${b.currency}`,
      })),
    }));
  });
  protected readonly activeRows = computed(() => this.rows().filter((row) => !row.archived));
  protected readonly archivedRows = computed(() => this.rows().filter((row) => row.archived));
  protected readonly activeStorages = computed(() =>
    this.storageItems().filter((storage) => !storage.archived),
  );

  protected readonly storagesError = computed(() =>
    this.storages.error() ? problemText(toApiProblem(this.storages.error()).code) : '',
  );
  protected readonly currenciesError = computed(() =>
    this.currencies.error() ? problemText(toApiProblem(this.currencies.error()).code) : '',
  );

  protected onChanged(notice: string): void {
    this.notice.set(notice);
    this.storages.reload();
  }

  protected onReloadRequested(): void {
    this.storages.reload();
  }

  protected retry(): void {
    if (this.currencies.error()) this.currencies.reload();
    this.storages.reload();
  }
}
