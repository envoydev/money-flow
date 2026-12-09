import { httpResource } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { problemText, toApiProblem } from '../../core/api/api-error';
import type { CurrencyList, StorageList } from '../../core/api/api-types';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { formatMoney } from '../../core/money';
import { MoveForm } from './move-form';
import { StorageForm } from './storage-form';
import { StorageItem, type StorageRow } from './storage-item';
import { STORAGES_URL } from './storages-api';
import { STORAGES_MESSAGES } from './storages.messages';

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

  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(STORAGES_MESSAGES);
  protected readonly notice = signal('');
  readonly #injector = inject(Injector);
  private readonly balancesHeading = viewChild<ElementRef<HTMLElement>>('balancesHeading');

  // Moves only on a successful load, so a failed reload leaves every alert in place.
  protected readonly listVersion = linkedSignal<StorageList | undefined, StorageList | undefined>({
    source: () => (this.storages.hasValue() ? this.storages.value() : undefined),
    computation: (next, previous) => next ?? previous?.value,
  });

  protected readonly currencyItems = computed(() =>
    this.currencies.hasValue() ? this.currencies.value().items : [],
  );
  // A failed reload keeps the last list, so the cards and forms keep their alerts and focus.
  protected readonly storageItems = computed(() => this.listVersion()?.items ?? []);

  protected readonly rows = computed((): StorageRow[] => {
    const exponents = new Map(this.currencyItems().map((c) => [c.code, c.exponent]));
    return this.storageItems().map((storage) => ({
      id: storage.id,
      name: storage.name,
      kind: this.m().kinds[storage.kind],
      archived: storage.archived,
      balances: storage.balances.map((b) => ({
        currency: b.currency,
        text: formatMoney(b.amountMinor, exponents.get(b.currency) ?? 0, b.currency),
      })),
    }));
  });
  protected readonly activeRows = computed(() => this.rows().filter((row) => !row.archived));
  protected readonly archivedRows = computed(() => this.rows().filter((row) => row.archived));
  protected readonly activeStorages = computed(() =>
    this.storageItems().filter((storage) => !storage.archived),
  );
  protected readonly usedCurrencies = computed(() => {
    const counts = new Map<string, number>();
    for (const storage of this.storageItems()) {
      for (const balance of storage.balances) {
        counts.set(balance.currency, (counts.get(balance.currency) ?? 0) + 1);
      }
    }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([code]) => code);
  });

  protected readonly storagesError = computed(() => {
    const error = this.storages.error();
    if (!error) return '';
    return this.listVersion() === undefined
      ? problemText(toApiProblem(error).code, this.#core())
      : this.m().stale;
  });
  protected readonly currenciesError = computed(() =>
    this.currencies.error()
      ? problemText(toApiProblem(this.currencies.error()).code, this.#core())
      : '',
  );

  protected onListChanged(notice: string): void {
    this.notice.set(notice);
    this.storages.reload();
    // The card that held focus has left its list.
    afterNextRender(() => this.balancesHeading()?.nativeElement.focus(), {
      injector: this.#injector,
    });
  }

  protected onReloadRequested(): void {
    this.storages.reload();
  }

  protected retry(): void {
    if (this.currencies.error()) this.currencies.reload();
    this.storages.reload();
  }
}
