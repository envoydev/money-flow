import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { PeriodsApi } from '../../core/api/periods-api';
import { ReferenceApi } from '../../core/api/reference-api';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { NAV_ICONS } from '../../core/icon/icons';
import { injectReloadOnChange } from '../../core/records-changed';
import { money } from './home-sums';
import { HOME_MESSAGES } from './home.messages';

@Component({
  selector: 'app-accounts-card',
  imports: [Icon, MatButtonModule, RouterLink],
  templateUrl: './accounts-card.html',
  styleUrl: './home-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountsCard {
  readonly start = input.required<string>();
  /** The main currency comes first among the totals. */
  readonly currency = input<string>();
  readonly exponents = input.required<ReadonlyMap<string, number>>();

  readonly #reference = inject(ReferenceApi);
  readonly #periods = inject(PeriodsApi);
  protected readonly m = inject(I18n).text(HOME_MESSAGES);
  protected readonly accountIcon = NAV_ICONS.accounts;

  protected readonly storages = resource({ loader: () => this.#reference.storages() });
  readonly #open = computed(() =>
    this.storages.hasValue() ? this.storages.value().items.filter((s) => !s.archived) : undefined,
  );
  /** Only an install with no account yet reads the balances the workbooks show. */
  protected readonly sheetBalances = resource({
    params: () => (this.#open()?.length === 0 ? this.start() : undefined),
    loader: ({ params }) => this.#periods.balances(params),
  });

  protected readonly loaded = computed(() => this.#open() !== undefined);
  protected readonly failed = computed(
    () => this.storages.error() !== undefined || this.sheetBalances.error() !== undefined,
  );
  protected readonly hasAccounts = computed(() => (this.#open()?.length ?? 0) > 0);

  protected readonly totals = computed(() => {
    const sums = new Map<string, number>();
    for (const storage of this.#open() ?? []) {
      for (const balance of storage.balances) {
        sums.set(balance.currency, (sums.get(balance.currency) ?? 0) + balance.amountMinor);
      }
    }
    const main = this.currency();
    return [...sums]
      .sort(([a], [b]) => Number(b === main) - Number(a === main) || a.localeCompare(b))
      .map(([currency, minor]) => ({ currency, text: money(minor, currency, this.exponents()) }));
  });

  protected readonly accounts = computed(() =>
    (this.#open() ?? []).map((storage) => ({
      id: storage.id,
      name: storage.name,
      balances: storage.balances.map((balance) =>
        money(balance.amountMinor, balance.currency, this.exponents()),
      ),
    })),
  );

  protected readonly sheetRows = computed(() =>
    (this.sheetBalances.hasValue() ? this.sheetBalances.value() : []).map((balance, index) => ({
      key: index,
      kind:
        Object.entries(this.m().balanceKinds).find(([kind]) => kind === balance.kind)?.[1] ??
        balance.kind.replaceAll('_', ' '),
      label: balance.label ?? '',
      amount: money(balance.amountMinor, balance.currency, this.exponents()),
    })),
  );

  constructor() {
    injectReloadOnChange(this.storages, this.sheetBalances);
  }

  protected retry(): void {
    this.storages.reload();
    this.sheetBalances.reload();
  }
}
