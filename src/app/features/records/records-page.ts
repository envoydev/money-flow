import { httpResource } from '@angular/common/http';
import { BreakpointObserver } from '@angular/cdk/layout';
import { NgTemplateOutlet } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatTableModule } from '@angular/material/table';
import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  computed,
  inject,
  linkedSignal,
  signal,
  viewChild,
  type ElementRef,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { asApiProblem, toApiProblem, problemText } from '../../core/api/api-error';
import type {
  CurrencyList,
  MoneyRecord,
  RecordPage,
  StorageList,
  YearTotals,
} from '../../core/api/api-types';
import { MONTH_PATTERN, localMonth, monthLabel, shiftMonth } from '../../core/dates';
import { formatAmount } from '../../core/money';
import { RecordForm } from './record-form';
import { RecordList } from './record-list';
import { PAGE_SIZE, RECORDS_URL, RecordsApi } from './records-api';

interface MorePages {
  items: readonly MoneyRecord[];
  cursor: string | null;
}

const NARROW_SCREEN = '(max-width: 599.98px)';

const startingPages = (first: RecordPage | undefined): MorePages => ({
  items: [],
  cursor: first?.nextCursor ?? null,
});

@Component({
  selector: 'app-records-page',
  imports: [NgTemplateOutlet, RecordForm, RecordList, RouterLink, MatButtonModule, MatTableModule],
  templateUrl: './records-page.html',
  styleUrl: './records-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordsPage {
  readonly #api = inject(RecordsApi);
  readonly #injector = inject(Injector);
  readonly #query = toSignal(inject(ActivatedRoute).queryParamMap);
  private readonly historyHeading = viewChild<ElementRef<HTMLElement>>('historyHeading');

  // The totals move, not the form: they hold no state, so a phone rotation keeps typed input.
  protected readonly narrow = toSignal(
    inject(BreakpointObserver)
      .observe(NARROW_SCREEN)
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );

  protected readonly month = computed(() => {
    const value = this.#query()?.get('month');
    return value && MONTH_PATTERN.test(value) ? value : localMonth();
  });
  protected readonly year = computed(() => this.month().slice(0, 4));
  protected readonly monthTitle = computed(() => monthLabel(this.month()));
  protected readonly previousMonth = computed(() => shiftMonth(this.month(), -1));
  protected readonly nextMonth = computed(() => shiftMonth(this.month(), 1));

  protected readonly currencies = httpResource<CurrencyList>(() => '/api/currencies');
  protected readonly storages = httpResource<StorageList>(() => '/api/storages');
  protected readonly first = httpResource<RecordPage>(() => ({
    url: RECORDS_URL,
    params: { limit: PAGE_SIZE, month: this.month() },
  }));
  protected readonly totals = httpResource<YearTotals>(() => ({
    url: '/api/totals',
    params: { year: this.year() },
  }));

  readonly #more = linkedSignal<RecordPage | undefined, MorePages>({
    source: () => (this.first.hasValue() ? this.first.value() : undefined),
    computation: startingPages,
  });

  // Moves only on a successful load, so a failed reload leaves the form's alert in place.
  protected readonly listVersion = linkedSignal<RecordPage | undefined, RecordPage | undefined>({
    source: () => (this.first.hasValue() ? this.first.value() : undefined),
    computation: (next, previous) => next ?? previous?.value,
  });

  protected readonly loadingMore = signal(false);
  protected readonly deletingId = signal<number | null>(null);
  protected readonly notice = linkedSignal({ source: this.month, computation: () => '' });
  protected readonly addedToMonth = linkedSignal<string, string | null>({
    source: this.month,
    computation: () => null,
  });
  protected readonly actionError = linkedSignal({ source: this.month, computation: () => '' });

  protected readonly currencyItems = computed(() =>
    this.currencies.hasValue() ? this.currencies.value().items : [],
  );
  protected readonly storageItems = computed(() =>
    this.storages.hasValue() ? this.storages.value().items : [],
  );
  protected readonly activeStorages = computed(() =>
    this.storageItems().filter((storage) => !storage.archived),
  );
  protected readonly storageNames = computed(
    () => new Map(this.storageItems().map((storage) => [storage.id, storage.name])),
  );
  protected readonly exponents = computed(
    () => new Map(this.currencyItems().map((currency) => [currency.code, currency.exponent])),
  );
  protected readonly records = computed(() =>
    this.first.hasValue() ? [...this.first.value().items, ...this.#more().items] : [],
  );
  protected readonly cursor = computed(() => this.#more().cursor);

  protected readonly totalColumns = ['currency', 'income', 'spend', 'net'] as const;
  protected readonly trackCurrency = (_index: number, row: { currency: string }) => row.currency;
  protected readonly monthTotals = computed(() => {
    if (!this.totals.hasValue()) return [];
    const found = this.totals.value().months.find((m) => m.month === this.month());
    const format = (minor: number, currency: string) =>
      formatAmount(minor, this.exponents().get(currency) ?? 0);
    return (found?.totals ?? []).map((t) => ({
      currency: t.currency,
      income: format(t.incomeMinor, t.currency),
      spend: format(t.spendMinor, t.currency),
      net: format(t.incomeMinor - t.spendMinor, t.currency),
    }));
  });
  protected readonly addedToTitle = computed(() => {
    const month = this.addedToMonth();
    return month === null ? '' : monthLabel(month);
  });

  protected readonly firstError = computed(() =>
    this.first.error() ? problemText(toApiProblem(this.first.error()).code) : '',
  );
  protected readonly currenciesError = computed(() =>
    this.currencies.error() ? problemText(toApiProblem(this.currencies.error()).code) : '',
  );
  protected readonly totalsError = computed(() =>
    this.totals.error() ? problemText(toApiProblem(this.totals.error()).code) : '',
  );

  protected onCreated(record: MoneyRecord): void {
    const month = record.periodStart.slice(0, 7);
    if (month === this.month()) {
      this.addedToMonth.set(null);
      this.notice.set('Record added.');
    } else {
      this.addedToMonth.set(month);
      this.notice.set(`Record added to ${monthLabel(month)}.`);
    }
    this.#reloadMonth();
  }

  protected onReloadRequested(): void {
    this.#reloadMonth();
  }

  protected retry(): void {
    if (this.currencies.error()) this.currencies.reload();
    if (this.storages.error()) this.storages.reload();
    if (this.totals.error()) this.totals.reload();
    this.first.reload();
  }

  protected retryTotals(): void {
    this.totals.reload();
  }

  protected async loadMore(): Promise<void> {
    const cursor = this.cursor();
    const month = this.month();
    if (cursor === null || this.loadingMore() || this.first.isLoading()) return;
    this.loadingMore.set(true);
    this.actionError.set('');
    try {
      const next = await this.#api.list(cursor, month);
      // A reload or a month change during the request restarts the pages; a stale answer is dropped.
      if (this.#more().cursor !== cursor || this.month() !== month) return;
      this.#more.update((more) => ({
        items: [...more.items, ...next.items],
        cursor: next.nextCursor,
      }));
      // The last page takes the focused Load more button away.
      if (next.nextCursor === null) {
        afterNextRender(() => this.historyHeading()?.nativeElement.focus(), {
          injector: this.#injector,
        });
      }
    } catch (error) {
      this.actionError.set(problemText(asApiProblem(error).code));
    } finally {
      this.loadingMore.set(false);
    }
  }

  protected async remove(id: number): Promise<void> {
    if (this.deletingId() !== null) return;
    // The confirmed row is about to disappear; park focus on a target that stays.
    this.historyHeading()?.nativeElement.focus();
    this.deletingId.set(id);
    this.notice.set('');
    this.addedToMonth.set(null);
    this.actionError.set('');
    try {
      await this.#api.remove(id);
      this.notice.set('Record deleted.');
      this.#reloadMonth();
    } catch (error) {
      const problem = asApiProblem(error);
      if (problem.code === 'not_found') {
        this.notice.set('That record was already deleted.');
        this.#reloadMonth();
      } else {
        this.actionError.set(problemText(problem.code));
      }
    } finally {
      this.deletingId.set(null);
    }
  }

  #reloadMonth(): void {
    this.#more.set(startingPages(this.first.hasValue() ? this.first.value() : undefined));
    this.first.reload();
    this.totals.reload();
  }
}
