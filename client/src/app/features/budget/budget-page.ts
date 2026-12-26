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
  viewChildren,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { asApiProblem, problemMessage, type ApiProblem } from '../../core/api/api-error';
import { BudgetApi, type BudgetLine } from '../../core/api/budget-api';
import { NamesApi } from '../../core/api/names-api';
import { ReferenceApi, exponentsOf } from '../../core/api/reference-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { categoryIcon, moreIcon, overBudgetIcon } from '../../core/icon/icons';
import { anyFailed, reloadFailed } from '../../core/load-failed/failed-reads';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { RefocusHeading } from '../../core/load-failed/refocus-heading';
import { pickedIcons } from '../../core/icon/picked-icons';
import { focusAfterRender, focusAfterRenderIfLost } from '../../core/focus';
import { formatMoney } from '../../core/money';
import { EmptyState } from '../../core/empty-state/empty-state';
import { PageHeader } from '../../core/page-header/page-header';
import { categoryTitle, withoutSavings } from '../../core/category-name/category-text';
import { ShownNames } from '../../core/category-name/shown-names';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { resetOnPeriod } from '../../core/period/reset-on-period';
import { lastValue } from '../../core/last-value';
import { injectQueuedReload, injectReloadOnChange } from '../../core/records-changed';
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

type Notice =
  | { readonly kind: 'copied'; readonly count: number }
  /** `nothing`: no earlier month has plans. `all_copied`: this month has them all already. */
  | { readonly kind: 'nothing' | 'all_copied' };

@Component({
  selector: 'app-budget-page',
  imports: [
    BudgetCard,
    EmptyState,
    Icon,
    LoadFailed,
    MatButtonModule,
    MatMenuModule,
    PageHeader,
    PlanForm,
    RefocusHeading,
  ],
  templateUrl: './budget-page.html',
  styleUrl: './budget-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BudgetPage {
  readonly #budgetApi = inject(BudgetApi);
  readonly #namesApi = inject(NamesApi);
  readonly #referenceApi = inject(ReferenceApi);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #selection = injectPeriodSelection();
  private readonly addButton = viewChild<string, ElementRef<HTMLButtonElement>>('addButton', {
    read: ElementRef,
  });

  readonly #budget = resource({
    params: () => this.#selection.start(),
    loader: ({ params }) => this.#budgetApi.forDay(params),
  });
  readonly #currencies = resource({ loader: () => this.#referenceApi.currencies() });
  readonly #names = resource({ loader: () => this.#namesApi.names() });
  readonly #nameTexts = inject(ShownNames).texts;

  protected readonly reloadBudget = injectQueuedReload(this.#budget);
  /** A saved plan can bring a new category with it. */
  protected readonly reloadPlans = injectQueuedReload(this.#budget, this.#names);

  protected readonly m = this.#i18n.text(BUDGET_MESSAGES);
  protected readonly moreIcon = moreIcon;
  protected readonly overBudgetIcon = overBudgetIcon;
  protected readonly adding = resetOnPeriod(this.#selection.start, false);
  protected readonly editingKey = resetOnPeriod<string | null>(this.#selection.start, null);
  private readonly cards = viewChildren(BudgetCard);
  protected readonly saving = computed(() => this.cards().some((card) => card.saving()));
  protected readonly copying = signal(false);
  /** The row the keyboard goes back to once the reload has drawn it again. */
  #savedKey: string | undefined;
  readonly #notice = resetOnPeriod<Notice | null>(this.#selection.start, null);
  readonly #copyProblem = resetOnPeriod<ApiProblem | undefined>(this.#selection.start, undefined);

  readonly #shown = lastValue(this.#budget, this.#selection.start);
  readonly #lastNames = lastValue(this.#names);
  protected readonly loaded = computed(
    () => this.#shown() !== undefined && this.#currencies.hasValue(),
  );
  protected readonly loadFailed = computed(() => anyFailed(this.#budget, this.#currencies));
  protected readonly namesFailed = computed(() => anyFailed(this.#names));
  /** A plan saved without these gets no month, a wrong amount or a wrong category. */
  protected readonly canAddPlan = computed(
    () => this.month() !== '' && this.#lastNames() !== undefined && this.#currencies.hasValue(),
  );
  protected readonly month = computed(() => this.#shown()?.month ?? '');
  protected readonly periodFailed = computed(
    () => this.#selection.start() === undefined && this.#selection.list.error() !== undefined,
  );

  protected readonly exponents = computed(() =>
    exponentsOf(this.#currencies.hasValue() ? this.#currencies.value().items : []),
  );
  protected readonly categoryOptions = computed(() =>
    withoutSavings(this.#lastNames()?.categories ?? []),
  );

  readonly #icons = computed(() => pickedIcons(this.#lastNames()));

  readonly #rows = computed(() =>
    (this.#shown()?.lines ?? []).map((line) => ({
      key: `${line.category ?? ''} ${line.currency}`,
      line,
      title: categoryTitle(line.category, this.#nameTexts()),
      icon: categoryIcon(line.category, line.categoryKind, this.#icons().get(line.category ?? '')),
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
    if (notice.kind === 'copied') return this.m().copied(notice.count);
    return notice.kind === 'nothing' ? this.m().nothingToCopy : this.m().allCopied;
  });
  protected readonly copyError = computed(() => {
    const problem = this.#copyProblem();
    return problem === undefined ? '' : problemMessage(problem, this.#core());
  });

  constructor() {
    injectReloadOnChange(this.#budget, this.#names);
    effect(() => {
      if (this.#budget.isLoading() || this.#savedKey === undefined) return;
      const key = this.#savedKey;
      this.#savedKey = undefined;
      untracked(() => this.#focusRow(key, focusAfterRenderIfLost));
    });
  }

  protected retry(): void {
    reloadFailed(this.#selection.list, this.#budget, this.#currencies, this.#names);
  }

  protected retryNames(): void {
    reloadFailed(this.#names);
  }

  protected openAdd(): void {
    if (this.canAddPlan()) this.adding.set(true);
  }

  protected toggleEditing(key: string): void {
    const closes = this.editingKey() === key;
    this.editingKey.set(closes ? null : key);
    if (closes) this.#focusRow(key);
  }

  protected planSaved(key: string): void {
    this.editingKey.set(null);
    this.#savedKey = key;
    this.reloadBudget();
  }

  protected planAdded(): void {
    this.reloadPlans();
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
      // set() stops a load in progress, so that load is started again.
      const wasLoading = this.#budget.isLoading();
      this.#budget.set(result.budget);
      if (wasLoading) this.reloadBudget();
      if (result.copied > 0) this.#notice.set({ kind: 'copied', count: result.copied });
      else if (result.from !== null) this.#notice.set({ kind: 'all_copied' });
      else if (openFormWhenNone && this.canAddPlan()) this.adding.set(true);
      else this.#notice.set({ kind: 'nothing' });
    } catch (error) {
      const problem = asApiProblem(error);
      if (problem.code === 'network') this.reloadBudget();
      if (this.month() === month) this.#copyProblem.set(problem);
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
