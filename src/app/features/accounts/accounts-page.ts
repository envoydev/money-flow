import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { AddOpener } from '../../core/add-opener';
import { problemText, toApiProblem } from '../../core/api/api-error';
import type { Storage, StorageList } from '../../core/api/api-types';
import { ReferenceApi, exponentsOf } from '../../core/api/reference-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { formatMoney } from '../../core/money';
import { PageHeader } from '../../core/page-header/page-header';
import { injectReloadOnChange } from '../../core/records-changed';
import { AccountCard, type AccountRow } from './account-card';
import { AccountForm } from './account-form';
import { ACCOUNTS_MESSAGES } from './accounts.messages';

@Component({
  selector: 'app-accounts-page',
  imports: [AccountCard, AccountForm, EmptyState, MatButtonModule, PageHeader],
  templateUrl: './accounts-page.html',
  styleUrl: './accounts-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountsPage {
  readonly #api = inject(ReferenceApi);
  readonly #addOpener = inject(AddOpener);
  readonly #injector = inject(Injector);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);

  protected readonly m = this.#i18n.text(ACCOUNTS_MESSAGES);
  protected readonly currencies = resource({ loader: () => this.#api.currencies() });
  protected readonly storages = resource({ loader: () => this.#api.storages() });
  protected readonly notice = signal('');
  protected readonly adding = signal(false);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');

  // Moves only on a successful load, so a failed reload leaves every alert in place.
  protected readonly listVersion = linkedSignal<StorageList | undefined, StorageList | undefined>({
    source: () => (this.storages.hasValue() ? this.storages.value() : undefined),
    computation: (next, previous) => next ?? previous?.value,
  });

  protected readonly currencyItems = computed(() =>
    this.currencies.hasValue() ? this.currencies.value().items : [],
  );
  readonly #accounts = computed(() => this.listVersion()?.items ?? []);

  protected readonly rows = computed((): AccountRow[] => {
    const exponents = exponentsOf(this.currencyItems());
    const kinds = this.m().kinds;
    return this.#accounts().map((account) => ({
      id: account.id,
      name: account.name,
      kind: kinds[account.kind],
      archived: account.archived,
      balances: account.balances.map((b) => ({
        currency: b.currency,
        text: formatMoney(b.amountMinor, exponents.get(b.currency) ?? 0, b.currency),
        debt: b.amountMinor < 0,
      })),
    }));
  });
  protected readonly activeRows = computed(() => this.rows().filter((row) => !row.archived));
  protected readonly archivedRows = computed(() => this.rows().filter((row) => row.archived));

  /** One sum per currency over the accounts in use; two currencies are never added together. */
  protected readonly totals = computed(() => {
    const exponents = exponentsOf(this.currencyItems());
    const sums = new Map<string, number>();
    for (const account of this.#accounts().filter((a: Storage) => !a.archived)) {
      for (const b of account.balances) {
        sums.set(b.currency, (sums.get(b.currency) ?? 0) + b.amountMinor);
      }
    }
    return [...sums].map(([currency, minor]) =>
      formatMoney(minor, exponents.get(currency) ?? 0, currency),
    );
  });
  protected readonly usedCurrencies = computed(() => {
    const counts = new Map<string, number>();
    for (const account of this.#accounts()) {
      for (const b of account.balances) counts.set(b.currency, (counts.get(b.currency) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([code]) => code);
  });

  protected readonly error = computed(() => {
    const failed = this.storages.error() ?? this.currencies.error();
    if (!failed) return '';
    return this.listVersion() === undefined
      ? problemText(toApiProblem(failed).code, this.#core())
      : this.m().stale;
  });
  protected readonly ready = computed(
    () => this.listVersion() !== undefined && this.currencies.hasValue(),
  );

  constructor() {
    injectReloadOnChange(this.storages);
  }

  protected moveMoney(): void {
    this.#addOpener.open({ tab: 'move' });
  }

  protected toggleForm(): void {
    this.adding.update((open) => !open);
  }

  protected onChanged(notice: string): void {
    this.notice.set(notice);
    this.storages.reload();
  }

  protected onListChanged(notice: string): void {
    this.onChanged(notice);
    // The card that held focus has left its list.
    afterNextRender(() => this.heading()?.nativeElement.focus(), { injector: this.#injector });
  }

  protected onCreated(): void {
    this.adding.set(false);
    this.onListChanged(this.m().added);
  }

  protected reload(): void {
    if (this.currencies.error()) this.currencies.reload();
    this.storages.reload();
  }
}
