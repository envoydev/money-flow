import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { AddOpener } from '../../core/add-opener';
import { asApiProblem, problemMessage } from '../../core/api/api-error';
import { NamesApi } from '../../core/api/names-api';
import { exponentsOf, ReferenceApi } from '../../core/api/reference-api';
import { BudgetApi } from '../../core/api/budget-api';
import { SavingsApi, type SavingsLine } from '../../core/api/savings-api';
import { CategoryName } from '../../core/category-name/category-name';
import { CORE_MESSAGES } from '../../core/core.messages';
import { formatDay } from '../../core/dates';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { LocalDay } from '../../core/local-day';
import { focusAfterRender } from '../../core/focus';
import { Icon } from '../../core/icon/icon';
import { lastValue } from '../../core/last-value';
import { overBudgetIcon } from '../../core/icon/icons';
import { anyFailed, reloadFailed } from '../../core/load-failed/failed-reads';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { formatMoney } from '../../core/money';
import { PageHeader } from '../../core/page-header/page-header';
import { categoryTitle } from '../../core/category-name/category-text';
import { ShownNames } from '../../core/category-name/shown-names';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { injectQueuedReload, injectReloadOnChange } from '../../core/records-changed';
import { goalPercent, monthlyNeed } from './goal';
import { GoalForm } from './goal-form';
import { NewSavingForm } from './new-saving-form';
import { SavingCard, type SavingRow } from './saving-card';
import { SAVINGS_MESSAGES } from './savings.messages';

const lineKey = (line: SavingsLine): string => `${line.category} ${line.currency ?? ''}`;

/**
 * A card keeps the key its line had first, so another currency cannot take it over. A saving that
 * gets its first currency, or loses its last, hands the key of the old line to the new one.
 */
function trackIds(
  lines: readonly SavingsLine[],
  before: ReadonlyMap<string, string> = new Map(),
): ReadonlyMap<string, string> {
  const keys = new Set(lines.map(lineKey));
  const gone = new Map([...before].filter(([key]) => !keys.has(key)));
  return new Map(
    lines.map((line) => {
      const key = lineKey(line);
      let id = before.get(key);
      if (id === undefined) {
        const none = lineKey({ ...line, currency: null });
        const old = [...gone.keys()].find((candidate) =>
          line.currency === null
            ? candidate.slice(0, candidate.lastIndexOf(' ')) === line.category
            : candidate === none,
        );
        if (old !== undefined) {
          id = gone.get(old);
          gone.delete(old);
        }
      }
      return [key, id ?? key];
    }),
  );
}

interface PotRow {
  readonly trackId: string;
  readonly category: string;
  readonly spentText: string | null;
  readonly gotBackText: string | null;
  readonly leftText: string | null;
  readonly over: boolean;
}

@Component({
  selector: 'app-savings-page',
  imports: [
    CategoryName,
    EmptyState,
    GoalForm,
    Icon,
    LoadFailed,
    MatButtonModule,
    NewSavingForm,
    PageHeader,
    SavingCard,
  ],
  templateUrl: './savings-page.html',
  styleUrl: './savings-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SavingsPage {
  readonly #savingsApi = inject(SavingsApi);
  readonly #budgetApi = inject(BudgetApi);
  readonly #referenceApi = inject(ReferenceApi);
  readonly #namesApi = inject(NamesApi);
  readonly #addOpener = inject(AddOpener);
  readonly #injector = inject(Injector);
  readonly #today = inject(LocalDay).day;
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #nameTexts = inject(ShownNames).texts;
  readonly #selection = injectPeriodSelection();

  protected readonly m = this.#i18n.text(SAVINGS_MESSAGES);
  readonly #savings = resource({
    params: () => this.#selection.start(),
    loader: ({ params }) => this.#savingsApi.list(params),
  });
  readonly #budget = resource({
    params: () => this.#selection.start(),
    loader: ({ params }) => this.#budgetApi.forDay(params),
  });
  readonly #currencies = resource({ loader: () => this.#referenceApi.currencies() });
  // Only the Ukrainian view needs them; with none, the stored names show.
  readonly #names = resource({
    params: () => (this.#i18n.lang() === 'uk' ? true : undefined),
    loader: () => this.#namesApi.names(),
  });

  protected readonly reload = injectQueuedReload(this.#savings, this.#budget, this.#names);

  protected readonly overBudgetIcon = overBudgetIcon;
  protected readonly adding = signal(false);
  protected readonly busy = signal(false);
  protected readonly notice = signal('');
  protected readonly error = signal('');
  private readonly goalForm = viewChild(GoalForm);
  private readonly newForm = viewChild(NewSavingForm);
  /** A form that leaves the page during its save would hide the result. */
  protected readonly goalSubmitting = computed(() => this.goalForm()?.submitting() ?? false);
  protected readonly newSubmitting = computed(() => this.newForm()?.submitting() ?? false);
  protected readonly periodFailed = computed(
    () => this.#selection.start() === undefined && this.#selection.list.error() !== undefined,
  );

  protected readonly currencyItems = computed(() =>
    this.#currencies.hasValue() ? this.#currencies.value().items : [],
  );
  // Both are kept when a later read of the same period fails, so an open form stays.
  readonly #list = lastValue(this.#savings, this.#selection.start);
  readonly #planned = lastValue(this.#budget, this.#selection.start);
  readonly #lines = computed(() => this.#list()?.items);
  readonly #trackIds = linkedSignal<
    readonly SavingsLine[] | undefined,
    ReadonlyMap<string, string>
  >({
    source: this.#lines,
    computation: (lines, previous) => trackIds(lines ?? [], previous?.value),
  });
  /** The saving whose goal form is open; it follows a saving that gets its first currency. */
  protected readonly editing = linkedSignal<readonly SavingsLine[] | undefined, string | null>({
    source: this.#lines,
    computation: (lines, previous) => {
      const key = previous?.value ?? null;
      if (lines === undefined || lines.some((line) => lineKey(line) === key)) return key;
      const moved = lines.find((line) => lineKey({ ...line, currency: null }) === key);
      return moved ? lineKey(moved) : null;
    },
  });
  protected readonly categories = computed(() => this.#lines()?.map((line) => line.category));
  protected readonly currenciesKnown = computed(() => this.#currencies.hasValue());
  protected readonly loaded = computed(() => this.#lines() !== undefined && this.currenciesKnown());
  protected readonly loadFailed = computed(() => anyFailed(this.#savings, this.#currencies));
  protected readonly budgetFailed = computed(() => anyFailed(this.#budget));
  protected readonly isEmpty = computed(() => this.#lines()?.length === 0);

  protected readonly savings = computed(() =>
    (this.#lines() ?? [])
      .filter((line) => line.kind === 'savings')
      .map((line) => this.#row(line, this.#trackId(line))),
  );
  protected readonly pots = computed(() =>
    (this.#lines() ?? [])
      .filter((line) => line.kind === 'pot')
      .map((line) => this.#potRow(line, this.#trackId(line))),
  );

  constructor() {
    injectReloadOnChange(this.#savings, this.#budget);
  }

  protected retry(): void {
    reloadFailed(this.#selection.list, this.#savings, this.#currencies, this.#budget);
  }

  protected retryBudget(): void {
    reloadFailed(this.#budget);
  }

  protected toggleAdding(): void {
    if (this.newSubmitting() || !this.currenciesKnown()) return;
    this.error.set('');
    this.adding.update((open) => !open);
    if (this.adding()) this.#focus('#saving-name');
  }

  protected onCreated(): void {
    this.adding.set(false);
    this.#changed(this.m().savingAdded);
    this.#focus('.new-saving');
  }

  protected move({ category, currency }: SavingRow, takeOut: boolean): void {
    this.error.set('');
    const period = this.#selection.elsewhere();
    this.#addOpener.open({
      tab: 'move',
      ...(period === undefined ? {} : { period }),
      saving: category,
      ...(currency === null ? {} : { currency }),
      ...(takeOut ? { takeOut } : {}),
    });
  }

  protected editGoal(key: string): void {
    if (this.goalSubmitting()) return;
    this.error.set('');
    const closes = this.editing() === key;
    this.editing.set(closes ? null : key);
    if (closes) this.#focusGoal(key);
  }

  protected onGoalSaved(key: string): void {
    this.editing.set(null);
    this.#changed(this.m().goalSaved);
    this.#focusGoal(key);
  }

  protected async removeGoal(row: SavingRow): Promise<void> {
    if (this.busy() || this.goalSubmitting() || row.currency === null) return;
    this.busy.set(true);
    this.error.set('');
    if (this.editing() === row.key) this.editing.set(null);
    try {
      await this.#savingsApi.removeGoal(row.category, row.currency);
      this.#changed(this.m().goalRemoved);
      this.#focusGoal(row.key);
    } catch (error) {
      const failed = asApiProblem(error);
      this.error.set(
        failed.code === 'network' ? this.m().lostOnSave : problemMessage(failed, this.#core()),
      );
      if (failed.code === 'network') this.reload();
    } finally {
      this.busy.set(false);
    }
  }

  #trackId(line: SavingsLine): string {
    const key = lineKey(line);
    return this.#trackIds().get(key) ?? key;
  }

  #focusGoal(key: string): void {
    this.#focus(`[data-saving="${CSS.escape(key)}"] .goal`);
  }

  #focus(selector: string): void {
    focusAfterRender(this.#host.nativeElement, this.#injector, selector);
  }

  #changed(notice: string): void {
    this.error.set('');
    this.notice.set(notice);
    this.reload();
  }

  #money(minor: number, currency: string): string {
    const exponent = exponentsOf(this.currencyItems()).get(currency);
    return exponent === undefined ? `${minor} ${currency}` : formatMoney(minor, exponent, currency);
  }

  #row(line: SavingsLine, trackId: string): SavingRow {
    const currency = line.currency;
    const saved = line.savedMinor;
    const goal = line.goal;
    const core = this.#core();
    const m = this.m();
    const today = this.#today();
    const showMoney = currency !== null;
    return {
      key: lineKey(line),
      trackId,
      category: line.category,
      title: categoryTitle(line.category, this.#nameTexts()),
      currency,
      savedText: showMoney && saved !== null ? this.#money(saved, currency) : null,
      depositsText: showMoney ? this.#money(Math.abs(line.depositsMinor), currency) : null,
      withdrawalsText: showMoney ? this.#money(Math.abs(line.withdrawalsMinor), currency) : null,
      goalValue: goal,
      goal:
        showMoney && goal !== null
          ? {
              targetText: this.#money(goal.targetMinor, currency),
              percent: goalPercent(saved ?? 0, goal.targetMinor),
              reached: (saved ?? 0) >= goal.targetMinor,
              leftText: this.#money(Math.max(0, goal.targetMinor - (saved ?? 0)), currency),
              dueText: goal.dueOn === null ? null : m.by(formatDay(goal.dueOn, core)),
              monthlyText: this.#monthly(
                goal.targetMinor - (saved ?? 0),
                goal.dueOn,
                today,
                currency,
              ),
            }
          : null,
    };
  }

  #monthly(left: number, dueOn: string | null, today: string, currency: string): string | null {
    const need = monthlyNeed(left, dueOn, today);
    return need === null ? null : this.m().monthly(this.#money(need, currency));
  }

  #potRow(line: SavingsLine, trackId: string): PotRow {
    const currency = line.currency;
    const planned = this.#planned()?.lines.find(
      (l) => l.category === line.category && l.currency === currency,
    );
    const leftMinor =
      currency !== null && planned?.plannedMinor != null
        ? planned.plannedMinor - planned.spentMinor
        : null;
    return {
      trackId,
      category: line.category,
      spentText: currency === null ? null : this.#money(Math.abs(line.withdrawalsMinor), currency),
      gotBackText: currency === null ? null : this.#money(Math.abs(line.depositsMinor), currency),
      leftText:
        leftMinor === null || currency === null ? null : this.#money(Math.abs(leftMinor), currency),
      over: leftMinor !== null && leftMinor < 0,
    };
  }
}
