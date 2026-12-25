import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  linkedSignal,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { AddOpener } from '../../core/add-opener';
import { asApiProblem, problemMessage } from '../../core/api/api-error';
import type { Storage, StorageBalance, StorageList } from '../../core/api/api-types';
import { ReferenceApi, exponentsOf } from '../../core/api/reference-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { formatDay } from '../../core/dates';
import { EmptyState } from '../../core/empty-state/empty-state';
import { focusAfterRenderIfLost } from '../../core/focus';
import { I18n } from '../../core/i18n/i18n';
import { reloadFailed } from '../../core/load-failed/failed-reads';
import { RefocusHeading } from '../../core/load-failed/refocus-heading';
import { LocalDay } from '../../core/local-day';
import { formatMoney } from '../../core/money';
import { PageHeader } from '../../core/page-header/page-header';
import { injectQueuedReload, injectReloadOnChange } from '../../core/records-changed';
import { AccountCard, type AccountRow } from './account-card';
import { AccountForm } from './account-form';
import { ACCOUNTS_MESSAGES } from './accounts.messages';

@Component({
  selector: 'app-accounts-page',
  imports: [AccountCard, AccountForm, EmptyState, MatButtonModule, PageHeader, RefocusHeading],
  templateUrl: './accounts-page.html',
  styleUrl: './accounts-page.scss',
  // A focus the user moves after the wish was made ends it.
  host: { '(focusin)': 'forgetAwaitedHeading()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountsPage {
  readonly #api = inject(ReferenceApi);
  readonly #addOpener = inject(AddOpener);
  readonly #today = inject(LocalDay).day;
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);

  protected readonly m = this.#i18n.text(ACCOUNTS_MESSAGES);
  protected readonly currencies = resource({ loader: () => this.#api.currencies() });
  protected readonly storages = resource({
    params: () => this.#today(),
    loader: ({ params }) => this.#api.storages(params),
  });
  protected readonly reloadStorages = injectQueuedReload(this.storages);
  protected readonly notice = signal('');
  protected readonly adding = signal(false);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly accountForm = viewChild(AccountForm);
  /** Set when the list heading should take the focus but is not in the page yet. */
  #headingAwaited = false;
  /** A form that leaves the page during its save would hide the result. */
  protected readonly formSubmitting = computed(() => this.accountForm()?.submitting() ?? false);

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
        countedOn: this.#countedOn(b, account.kind),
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
    return this.ready() ? this.m().stale : problemMessage(asApiProblem(failed.cause), this.#core());
  });
  protected readonly ready = computed(
    () => this.listVersion() !== undefined && this.currencies.hasValue(),
  );

  constructor() {
    injectReloadOnChange(this.storages);
    effect(() => {
      if (!this.heading() || !this.#headingAwaited) return;
      this.#headingAwaited = false;
      focusAfterRenderIfLost(
        () => this.heading()?.nativeElement.parentElement,
        this.#injector,
        '#accounts-heading',
      );
    });
    effect(() => {
      if (this.storages.error()) this.forgetAwaitedHeading();
    });
    // The list leaves with its last account, and the focus on its heading would fall to the page.
    let headingShown = false;
    effect(() => {
      const shown = this.heading() !== undefined;
      if (headingShown && !shown) {
        focusAfterRenderIfLost(this.#host, this.#injector, 'app-empty-state button');
      }
      headingShown = shown;
    });
  }

  /** The import gives the wallet its amount too, but that is a count of the user in the sheets. */
  #countedOn({ asOf, fromBank }: StorageBalance, kind: Storage['kind']): string {
    if (asOf === null) return '';
    const day = formatDay(asOf, this.#core());
    return fromBank && kind !== 'wallet' ? this.m().bankBalanceOf(day) : this.m().yourCountOf(day);
  }

  protected forgetAwaitedHeading(): void {
    this.#headingAwaited = false;
  }

  protected moveMoney(): void {
    this.#addOpener.open({ tab: 'move' });
  }

  protected toggleForm(): void {
    if (this.formSubmitting()) return;
    this.adding.update((open) => !open);
  }

  protected onChanged(notice: string): void {
    this.notice.set(notice);
    this.reloadStorages();
  }

  protected onListChanged(notice: string): void {
    this.onChanged(notice);
    // The card or the form that held focus has left the page.
    afterNextRender(
      () => {
        const heading = this.heading()?.nativeElement;
        if (heading) heading.focus();
        // The first account: the heading comes with the next read of the list.
        else this.#headingAwaited = true;
      },
      { injector: this.#injector },
    );
  }

  protected onCreated(): void {
    this.adding.set(false);
    this.onListChanged(this.m().added);
  }

  protected reload(): void {
    reloadFailed(this.storages, this.currencies);
  }
}
