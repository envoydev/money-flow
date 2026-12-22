import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { AddOpener } from '../../core/add-opener';
import { asApiProblem, problemMessage } from '../../core/api/api-error';
import { exponentsOf, ReferenceApi } from '../../core/api/reference-api';
import { BudgetApi } from '../../core/api/budget-api';
import { SavingsApi, type SavingsLine } from '../../core/api/savings-api';
import { CategoryName } from '../../core/category-name/category-name';
import { CORE_MESSAGES } from '../../core/core.messages';
import { formatDay, localToday } from '../../core/dates';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { focusAfterRender } from '../../core/focus';
import { Icon } from '../../core/icon/icon';
import { overBudgetIcon } from '../../core/icon/icons';
import { formatMoney } from '../../core/money';
import { PageHeader } from '../../core/page-header/page-header';
import { blockTitle } from '../../core/period/period';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { injectReloadOnChange } from '../../core/records-changed';
import { goalPercent, monthlyNeed } from './goal';
import { GoalForm } from './goal-form';
import { NewSavingForm } from './new-saving-form';
import { SavingCard, type SavingRow } from './saving-card';
import { SAVINGS_MESSAGES } from './savings.messages';

interface PotRow {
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
  readonly #addOpener = inject(AddOpener);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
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

  protected readonly overBudgetIcon = overBudgetIcon;
  protected readonly adding = signal(false);
  protected readonly editing = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly notice = signal('');
  protected readonly problem = signal('');

  protected readonly currencyItems = computed(() =>
    this.#currencies.hasValue() ? this.#currencies.value().items : [],
  );
  readonly #lines = computed(() =>
    this.#savings.hasValue() ? this.#savings.value().items : undefined,
  );
  protected readonly loaded = computed(() => this.#lines() !== undefined);
  protected readonly loadFailed = computed(() => this.#savings.error() !== undefined);
  protected readonly isEmpty = computed(() => this.#lines()?.length === 0);

  protected readonly savings = computed(() =>
    (this.#lines() ?? []).filter((line) => line.kind === 'savings').map((line) => this.#row(line)),
  );
  protected readonly pots = computed(() =>
    (this.#lines() ?? []).filter((line) => line.kind === 'pot').map((line) => this.#potRow(line)),
  );

  constructor() {
    injectReloadOnChange(this.#savings, this.#budget);
  }

  protected toggleAdding(): void {
    this.adding.update((open) => !open);
    if (this.adding()) this.#focus('#saving-name');
  }

  protected onCreated(): void {
    this.adding.set(false);
    this.#changed(this.m().savingAdded);
    this.#focus('.new-saving');
  }

  protected reload(): void {
    this.#savings.reload();
    this.#budget.reload();
  }

  protected move(category: string, takeOut: boolean): void {
    this.#addOpener.open(
      takeOut ? { tab: 'move', saving: category, takeOut } : { tab: 'move', saving: category },
    );
  }

  protected editGoal(category: string): void {
    const closes = this.editing() === category;
    this.editing.set(closes ? null : category);
    if (closes) this.#focusGoal(category);
  }

  protected onGoalSaved(category: string): void {
    this.editing.set(null);
    this.#changed(this.m().goalSaved);
    this.#focusGoal(category);
  }

  protected async removeGoal(row: SavingRow): Promise<void> {
    if (this.busy() || row.currency === null) return;
    this.busy.set(true);
    this.problem.set('');
    try {
      await this.#savingsApi.removeGoal(row.category, row.currency);
      this.#changed(this.m().goalRemoved);
      this.#focusGoal(row.category);
    } catch (error) {
      const failed = asApiProblem(error);
      this.problem.set(
        failed.code === 'network' ? this.m().lostOnSave : problemMessage(failed, this.#core()),
      );
    } finally {
      this.busy.set(false);
    }
  }

  #focusGoal(category: string): void {
    this.#focus(`[data-saving="${CSS.escape(category)}"] .goal`);
  }

  #focus(selector: string): void {
    focusAfterRender(this.#host.nativeElement, this.#injector, selector);
  }

  #changed(notice: string): void {
    this.notice.set(notice);
    this.reload();
  }

  #money(minor: number, currency: string): string {
    const exponent = exponentsOf(this.currencyItems()).get(currency);
    return exponent === undefined ? `${minor} ${currency}` : formatMoney(minor, exponent, currency);
  }

  #row(line: SavingsLine): SavingRow {
    const currency = line.currency;
    const saved = line.savedMinor;
    const goal = line.goal;
    const core = this.#core();
    const m = this.m();
    const today = localToday();
    const showMoney = currency !== null;
    return {
      category: line.category,
      title: blockTitle(line.category, core),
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

  #potRow(line: SavingsLine): PotRow {
    const currency = line.currency;
    const planned = this.#budget.hasValue()
      ? this.#budget
          .value()
          .lines.find((l) => l.category === line.category && l.currency === currency)
      : undefined;
    const leftMinor =
      currency !== null && planned?.plannedMinor != null
        ? planned.plannedMinor - planned.spentMinor
        : null;
    return {
      category: line.category,
      spentText: currency === null ? null : this.#money(Math.abs(line.withdrawalsMinor), currency),
      gotBackText: currency === null ? null : this.#money(Math.abs(line.depositsMinor), currency),
      leftText:
        leftMinor === null || currency === null ? null : this.#money(Math.abs(leftMinor), currency),
      over: leftMinor !== null && leftMinor < 0,
    };
  }
}
