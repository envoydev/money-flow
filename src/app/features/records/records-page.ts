import { httpResource } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
  viewChild,
  type ElementRef,
} from '@angular/core';
import { asApiProblem, toApiProblem, problemText } from '../../core/api/api-error';
import type { CurrencyList, MoneyRecord, RecordPage } from '../../core/api/api-types';
import { RecordForm } from './record-form';
import { RecordList } from './record-list';
import { PAGE_SIZE, RECORDS_URL, RecordsApi } from './records-api';

interface MorePages {
  items: readonly MoneyRecord[];
  cursor: string | null;
}

const startingPages = (first: RecordPage | undefined): MorePages => ({
  items: [],
  cursor: first?.nextCursor ?? null,
});

@Component({
  selector: 'app-records-page',
  imports: [RecordForm, RecordList],
  templateUrl: './records-page.html',
  styleUrl: './records-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordsPage {
  readonly #api = inject(RecordsApi);
  private readonly historyHeading = viewChild<ElementRef<HTMLElement>>('historyHeading');

  protected readonly currencies = httpResource<CurrencyList>(() => '/api/currencies');
  protected readonly first = httpResource<RecordPage>(() => ({
    url: RECORDS_URL,
    params: { limit: PAGE_SIZE },
  }));

  readonly #more = linkedSignal<RecordPage | undefined, MorePages>({
    source: () => (this.first.hasValue() ? this.first.value() : undefined),
    computation: startingPages,
  });

  protected readonly loadingMore = signal(false);
  protected readonly deletingId = signal<number | null>(null);
  protected readonly notice = signal('');
  protected readonly actionError = signal('');

  protected readonly currencyItems = computed(() =>
    this.currencies.hasValue() ? this.currencies.value().items : [],
  );
  protected readonly exponents = computed(
    () => new Map(this.currencyItems().map((currency) => [currency.code, currency.exponent])),
  );
  protected readonly records = computed(() =>
    this.first.hasValue() ? [...this.first.value().items, ...this.#more().items] : [],
  );
  protected readonly cursor = computed(() => this.#more().cursor);

  protected readonly firstError = computed(() =>
    this.first.error() ? problemText(toApiProblem(this.first.error()).code) : '',
  );
  protected readonly currenciesError = computed(() =>
    this.currencies.error() ? problemText(toApiProblem(this.currencies.error()).code) : '',
  );

  protected onChanged(notice: string): void {
    this.notice.set(notice);
    this.#reloadFirstPage();
  }

  protected onReloadRequested(): void {
    this.#reloadFirstPage();
  }

  protected retry(): void {
    this.currencies.reload();
    this.first.reload();
  }

  protected async loadMore(): Promise<void> {
    const cursor = this.cursor();
    if (cursor === null || this.loadingMore()) return;
    this.loadingMore.set(true);
    this.actionError.set('');
    try {
      const next = await this.#api.list(cursor);
      // A reload during the request restarts the pages; a stale answer is dropped.
      if (this.#more().cursor !== cursor) return;
      this.#more.update((more) => ({
        items: [...more.items, ...next.items],
        cursor: next.nextCursor,
      }));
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
    this.actionError.set('');
    try {
      await this.#api.remove(id);
      this.notice.set('Record deleted.');
      this.#reloadFirstPage();
    } catch (error) {
      const problem = asApiProblem(error);
      if (problem.code === 'not_found') {
        this.notice.set('That record was already deleted.');
        this.#reloadFirstPage();
      } else {
        this.actionError.set(problemText(problem.code));
      }
    } finally {
      this.deletingId.set(null);
    }
  }

  #reloadFirstPage(): void {
    this.#more.set(startingPages(this.first.hasValue() ? this.first.value() : undefined));
    this.first.reload();
  }
}
