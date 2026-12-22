import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  resource,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { asApiProblem, problemMessage, type ApiProblem } from '../../core/api/api-error';
import { BudgetApi, type BudgetLine } from '../../core/api/budget-api';
import { PeriodsApi } from '../../core/api/periods-api';
import { ReferenceApi, exponentsOf } from '../../core/api/reference-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { categoryIcon, moreIcon, overBudgetIcon } from '../../core/icon/icons';
import { pickedIcons } from '../../core/icon/picked-icons';
import { focusAfterRender, focusAfterRenderIfLost } from '../../core/focus';
import { formatMoney } from '../../core/money';
import { EmptyState } from '../../core/empty-state/empty-state';
import { PageHeader } from '../../core/page-header/page-header';
import { blockTitle, withoutSavings } from '../../core/period/period';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { injectReloadOnChange } from '../../core/records-changed';
import { BudgetCard } from './budget-card';
import { PlanForm } from './plan-form';
import { BUDGET_MESSAGES } from './budget.messages';

interface CurrencySum {
  readonly currency: string;
  readonly planned: string;
  readonly spent: string;
  readonly rest: string;
  readonly over: boolean;
}

type Notice = { readonly kind: 'copied'; readonly count: number } | { readonly kind: 'nothing' };

@Component({
  selector: 'app-budget-page',
  imports: [BudgetCard, EmptyState, Icon, MatButtonModule, MatMenuModule, PageHeader, PlanForm],
  templateUrl: './budget-page.html',
  styleUrl: './budget-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BudgetPage {
  readonly #budgetApi = inject(BudgetApi);
  readonly #periodsApi = inject(PeriodsApi);
  readonly #referenceApi = inject(ReferenceApi);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #selection = injectPeriodSelection();
  private readonly addButton = viewChild<ElementRef<HTMLButtonElement>>('addButton');

  readonly #budget = resource({
    params: () => this.#selection.start(),
    loader: ({ params }) => this.#budgetApi.forDay(params),
  });
  readonly #currencies = resource({ loader: () => this.#referenceApi.currencies() });
  readonly #names = resource({ loader: () => this.#periodsApi.names() });

  protected readonly m = this.#i18n.text(BUDGET_MESSAGES);
  protected readonly moreIcon = moreIcon;
  protected readonly overBudgetIcon = overBudgetIcon;
  protected readonly adding = signal(false);
  protected readonly editingKey = signal<string | null>(null);
  protected readonly copying = signal(false);
  /** The row the keyboard goes back to once the reload has drawn it again. */
  #savedKey: string | undefined;
  readonly #notice = signal<Notice | null>(null);
  readonly #copyProblem = signal<ApiProblem | undefined>(undefined);

  readonly #shown = computed(() => (this.#budget.hasValue() ? this.#budget.value() : undefined));
  protected readonly loaded = computed(() => this.#shown() !== undefined);
  protected readonly loadFailed = computed(() => this.#budget.error() !== undefined);
  protected readonly month = computed(() => this.#shown()?.month ?? '');

  protected readonly exponents = computed(() =>
    exponentsOf(this.#currencies.hasValue() ? this.#currencies.value().items : []),
  );
  protected readonly categoryOptions = computed(() =>
    withoutSavings(this.#names.hasValue() ? this.#names.value().blocks : []),
  );

  readonly #icons = computed(() =>
    pickedIcons(this.#names.hasValue() ? this.#names.value() : undefined),
  );

  readonly #rows = computed(() =>
    (this.#shown()?.lines ?? []).map((line) => ({
      key: `${line.category ?? ''} ${line.currency}`,
      line,
      title: blockTitle(line.category, this.#core()),
      icon: categoryIcon(line.category, this.#icons().get(line.category ?? '')),
      exponent: this.exponents().get(line.currency) ?? 0,
    })),
  );
  protected readonly plannedRows = computed(() =>
    this.#rows().filter((row) => row.line.plannedMinor !== null),
  );
  protected readonly unplannedRows = computed(() =>
    this.#rows().filter((row) => row.line.plannedMinor === null),
  );

  protected readonly sums = computed(() => {
    const byCurrency = new Map<string, BudgetLine[]>();
    for (const line of this.#shown()?.lines ?? []) {
      byCurrency.set(line.currency, [...(byCurrency.get(line.currency) ?? []), line]);
    }
    return [...byCurrency].map(([currency, lines]): CurrencySum => {
      const exponent = this.exponents().get(currency) ?? 0;
      const planned = lines.reduce((sum, line) => sum + (line.plannedMinor ?? 0), 0);
      const spent = lines.reduce((sum, line) => sum + line.spentMinor, 0);
      const over = spent > planned;
      return {
        currency,
        planned: formatMoney(planned, exponent, currency),
        spent: formatMoney(spent, exponent, currency),
        rest: `${over ? this.m().overBy : this.m().left} ${formatMoney(Math.abs(planned - spent), exponent, currency)}`,
        over,
      };
    });
  });

  protected readonly noticeText = computed(() => {
    const notice = this.#notice();
    if (notice === null) return '';
    return notice.kind === 'copied' ? this.m().copied(notice.count) : this.m().nothingToCopy;
  });
  protected readonly copyError = computed(() => {
    const problem = this.#copyProblem();
    return problem === undefined ? '' : problemMessage(problem, this.#core());
  });

  constructor() {
    injectReloadOnChange(this.#budget);
    effect(() => {
      if (this.#budget.isLoading() || this.#savedKey === undefined) return;
      const key = this.#savedKey;
      this.#savedKey = undefined;
      untracked(() => this.#focusRow(key, focusAfterRenderIfLost));
    });
  }

  protected toggleEditing(key: string): void {
    const closes = this.editingKey() === key;
    this.editingKey.set(closes ? null : key);
    if (closes) this.#focusRow(key);
  }

  protected planSaved(key: string): void {
    this.editingKey.set(null);
    this.#savedKey = key;
    this.#budget.reload();
  }

  protected planAdded(): void {
    this.#budget.reload();
    this.#names.reload();
    this.closeAdd();
  }

  protected closeAdd(): void {
    this.adding.set(false);
    afterNextRender(() => this.addButton()?.nativeElement.focus(), { injector: this.#injector });
  }

  /** From an empty month a copy that finds nothing leads to the plan form instead. */
  protected async copyPlans(openFormWhenNone: boolean): Promise<void> {
    if (this.copying()) return;
    this.copying.set(true);
    const month = this.month();
    this.#notice.set(null);
    this.#copyProblem.set(undefined);
    try {
      const result = await this.#budgetApi.copyPlans(month);
      if (this.month() !== month) return;
      if (result.copied === 0) {
        if (openFormWhenNone) this.adding.set(true);
        else this.#notice.set({ kind: 'nothing' });
        return;
      }
      this.#budget.set(result.budget);
      this.#notice.set({ kind: 'copied', count: result.copied });
    } catch (error) {
      if (this.month() === month) this.#copyProblem.set(asApiProblem(error));
    } finally {
      this.copying.set(false);
    }
  }

  #focusRow(key: string, focus = focusAfterRender): void {
    focus(
      this.#host.nativeElement,
      this.#injector,
      `[data-row="${CSS.escape(key)}"] .row-button`,
      '.add-plan',
    );
  }
}
