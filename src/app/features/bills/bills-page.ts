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
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import type { IconDefinition } from '@fortawesome/free-solid-svg-icons';
import { AddOpener } from '../../core/add-opener';
import { asApiProblem, problemMessage, type ApiProblem } from '../../core/api/api-error';
import { BillsApi, type Bill, type BillStatus } from '../../core/api/bills-api';
import { NamesApi } from '../../core/api/names-api';
import { ReferenceApi, exponentsOf } from '../../core/api/reference-api';
import { SavingsApi } from '../../core/api/savings-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { formatDay, localToday } from '../../core/dates';
import { focusAfterRender } from '../../core/focus';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { lastValue } from '../../core/last-value';
import { LocalDay } from '../../core/local-day';
import { overdueIcon, paidIcon, setAsideIcon, toPayIcon } from '../../core/icon/icons';
import { anyFailed, reloadFailed } from '../../core/load-failed/failed-reads';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { formatMoney } from '../../core/money';
import { PageHeader } from '../../core/page-header/page-header';
import { categoryTitle } from '../../core/category-name/category-text';
import { ShownNames } from '../../core/category-name/shown-names';
import { paidFromOf, paidFromValue, savingTitle, savingsIn } from '../../core/paid-from';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { resetOnPeriod } from '../../core/period/reset-on-period';
import { RecordsChanged, injectReloadOnChange } from '../../core/records-changed';
import { BILLS_MESSAGES } from './bills.messages';

type TabKey = 'all' | BillStatus;

const STATUS_ICONS: Readonly<Record<BillStatus, IconDefinition>> = {
  overdue: overdueIcon,
  to_pay: toPayIcon,
  set_aside: setAsideIcon,
  paid: paidIcon,
};
const PAYABLE: readonly BillStatus[] = ['to_pay', 'overdue'];
const BILL_CATEGORY = 'mandatory';

interface PaidNotice {
  readonly id: number;
  readonly name: string;
}

@Component({
  selector: 'app-bills-page',
  imports: [
    EmptyState,
    Icon,
    LoadFailed,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    PageHeader,
  ],
  templateUrl: './bills-page.html',
  styleUrl: './bills-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BillsPage {
  readonly #billsApi = inject(BillsApi);
  readonly #changed = inject(RecordsChanged);
  readonly #referenceApi = inject(ReferenceApi);
  readonly #namesApi = inject(NamesApi);
  readonly #savingsApi = inject(SavingsApi);
  readonly #addOpener = inject(AddOpener);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #nameTexts = inject(ShownNames).texts;
  readonly #selection = injectPeriodSelection();

  readonly #today = inject(LocalDay).day;
  readonly #bills = resource({
    params: () => {
      const period = this.#selection.start();
      return period === undefined ? undefined : { period, today: this.#today() };
    },
    loader: ({ params }) => this.#billsApi.listBills(params.period, params.today),
  });
  readonly #currencies = resource({ loader: () => this.#referenceApi.currencies() });
  readonly #storages = resource({ loader: () => this.#referenceApi.storages() });
  readonly #savings = resource({
    params: () => this.#today(),
    loader: ({ params }) => this.#savingsApi.list(params),
  });
  readonly #lastSavings = lastValue(this.#savings);
  // With none, the stored names show.
  readonly #names = resource({ loader: () => this.#namesApi.names() });

  protected readonly m = this.#i18n.text(BILLS_MESSAGES);
  protected readonly selectedTab = signal<TabKey>('all');
  // Kept when a later read of the same period fails, so the list and an open question stay.
  readonly #all = lastValue(this.#bills, this.#selection.start);
  /** The row that asks what paid it; another period closes it, and so does its payment. */
  protected readonly paying = linkedSignal<
    { start: string | undefined; bills: readonly Bill[] | undefined },
    number | null
  >({
    source: () => ({ start: this.#selection.start(), bills: this.#all() }),
    computation: ({ start, bills }, previous) => {
      if (previous === undefined || previous.source.start !== start) return null;
      const bill = bills?.find((b) => b.id === previous.value);
      return bill && !PAYABLE.includes(bill.status) ? null : previous.value;
    },
  });
  /** The account or the saving, as `paidFromValue` writes it. */
  protected readonly paidFrom = signal('');
  protected readonly busy = signal(false);
  protected readonly notice = resetOnPeriod<PaidNotice | null>(this.#selection.start, null);
  readonly #problem = resetOnPeriod<ApiProblem | undefined>(this.#selection.start, undefined);

  protected readonly loaded = computed(
    () => this.#all() !== undefined && this.#currencies.hasValue(),
  );
  protected readonly loadFailed = computed(() => anyFailed(this.#bills, this.#currencies));
  protected readonly isEmpty = computed(() => this.#all()?.length === 0);
  protected readonly periodFailed = computed(
    () => this.#selection.start() === undefined && this.#selection.list.error() !== undefined,
  );
  /** Until then an empty list does not say that the user has no account and no saving. */
  protected readonly placesKnown = computed(
    () => this.#storages.hasValue() && this.#lastSavings() !== undefined,
  );
  protected readonly placesFailed = computed(() => {
    if (this.#storages.error() !== undefined) return this.m().accountsFailed;
    return this.#savings.error() === undefined ? undefined : this.m().savingsFailed;
  });
  protected readonly error = computed(() => {
    const problem = this.#problem();
    return problem === undefined ? '' : problemMessage(problem, this.#core());
  });

  readonly #exponents = computed(() =>
    exponentsOf(this.#currencies.hasValue() ? this.#currencies.value().items : []),
  );
  protected readonly accounts = computed(() =>
    (this.#storages.hasValue() ? this.#storages.value().items : [])
      .filter((storage) => !storage.archived)
      .map(({ id, name }) => ({ value: paidFromValue({ storageId: id, saving: null }), name })),
  );
  protected readonly savings = computed(() => {
    const bill = this.#all()?.find(({ id }) => id === this.paying());
    if (bill === undefined) return [];
    const categories = this.#names.hasValue() ? this.#names.value().categories : [];
    return this.#savingsFor(bill).map((saving) => ({
      value: paidFromValue({ storageId: null, saving }),
      name: savingTitle(saving, categories, this.#nameTexts()),
    }));
  });

  protected readonly tabs = computed(() => {
    const bills = this.#all() ?? [];
    const m = this.m();
    const count = (status: BillStatus): number => bills.filter((b) => b.status === status).length;
    return [
      { key: 'all' as const, label: m.all, count: bills.length },
      { key: 'to_pay' as const, label: m.toPay, count: count('to_pay') },
      { key: 'overdue' as const, label: m.overdue, count: count('overdue') },
      { key: 'paid' as const, label: m.done, count: count('paid') },
    ];
  });

  protected readonly rows = computed(() => {
    const tab = this.selectedTab();
    const m = this.m();
    const statusText: Readonly<Record<BillStatus, string>> = {
      overdue: m.statusOverdue,
      to_pay: m.statusToPay,
      set_aside: m.statusSetAside,
      paid: m.statusPaid,
    };
    return (this.#all() ?? [])
      .filter((bill) => tab === 'all' || bill.status === tab)
      .map((bill) => ({
        bill,
        name: bill.note ?? categoryTitle(bill.category, this.#nameTexts()),
        when: bill.occurredOn === null ? m.noDay : formatDay(bill.occurredOn, this.#core()),
        amount: this.#money(Math.abs(bill.amountMinor), bill.currency),
        statusText: statusText[bill.status],
        icon: STATUS_ICONS[bill.status],
        canPay: PAYABLE.includes(bill.status),
        canUndo: bill.paidOn !== null,
      }));
  });

  protected readonly sumsTitle = computed(() =>
    this.selectedTab() === 'all' ? this.m().stillToPay : this.m().total,
  );
  /** Among all rows only the ones still to pay count, because the paid ones are already spent. */
  protected readonly sums = computed(() => {
    const byCurrency = new Map<string, number>();
    const all = this.selectedTab() === 'all';
    for (const { bill, canPay } of this.rows()) {
      if (all && !canPay) continue;
      byCurrency.set(
        bill.currency,
        (byCurrency.get(bill.currency) ?? 0) + Math.abs(bill.amountMinor),
      );
    }
    return [...byCurrency].map(([currency, minor]) => ({
      currency,
      text: this.#money(minor, currency),
    }));
  });

  constructor() {
    injectReloadOnChange(this.#bills, this.#savings);
  }

  protected select(tab: TabKey): void {
    this.selectedTab.set(tab);
  }

  protected openAdd(): void {
    const period = this.#selection.elsewhere();
    this.#addOpener.open({
      tab: 'spend',
      category: BILL_CATEGORY,
      ...(period === undefined ? {} : { period }),
      notPaid: true,
    });
  }

  protected retry(): void {
    reloadFailed(
      this.#selection.list,
      this.#bills,
      this.#currencies,
      this.#storages,
      this.#savings,
    );
  }

  protected reloadPlaces(): void {
    reloadFailed(this.#storages, this.#savings);
  }

  protected startPay(bill: Bill): void {
    if (!this.placesKnown()) return;
    this.#problem.set(undefined);
    this.notice.set(null);
    const first = this.accounts()[0];
    if (first === undefined && this.#savingsFor(bill).length === 0) {
      void this.#pay(bill, '');
      return;
    }
    this.paidFrom.set(first?.value ?? '');
    this.paying.set(bill.id);
    this.#focusRow(bill.id, 'select');
  }

  protected cancelPay(bill: Bill): void {
    if (this.busy()) return;
    this.paying.set(null);
    this.#focusRow(bill.id, '.pay');
  }

  protected choosePlace(event: Event): void {
    if (event.target instanceof HTMLSelectElement) this.paidFrom.set(event.target.value);
  }

  protected undoNotice(): void {
    const bill = this.#all()?.find((b) => b.id === this.notice()?.id);
    if (bill !== undefined) void this.undo(bill);
  }

  protected confirmPay(event: Event, bill: Bill): void {
    event.preventDefault();
    void this.#pay(bill, this.paidFrom());
  }

  protected async undo(bill: Bill): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.#problem.set(undefined);
    const period = this.#selection.start();
    try {
      const updated = await this.#billsApi.undoPayment(bill.id, localToday());
      this.#changed.notify();
      if (this.#selection.start() !== period) return;
      this.#replace(updated);
      if (this.notice()?.id === bill.id) this.notice.set(null);
      this.#focusRow(bill.id, '.pay');
    } catch (error) {
      this.#failed(asApiProblem(error), period);
    } finally {
      this.busy.set(false);
    }
  }

  #savingsFor(bill: Bill): string[] {
    return savingsIn(this.#lastSavings()?.items ?? [], bill.currency);
  }

  async #pay(bill: Bill, paidFrom: string): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.#problem.set(undefined);
    const period = this.#selection.start();
    try {
      const { storageId, saving } = paidFromOf(paidFrom);
      const updated = await this.#billsApi.pay(bill.id, {
        paidOn: localToday(),
        ...(storageId === null ? {} : { storageId }),
        ...(saving === null ? {} : { saving }),
      });
      this.#changed.notify();
      if (this.#selection.start() !== period) return;
      this.#replace(updated);
      this.paying.set(null);
      this.notice.set({
        id: bill.id,
        name: bill.note ?? categoryTitle(bill.category, this.#nameTexts()),
      });
      this.#focusRow(bill.id, '.undo');
    } catch (error) {
      this.#failed(asApiProblem(error), period);
    } finally {
      this.busy.set(false);
    }
  }

  /** A row that left the open tab hands the focus to the notice, else to the tab. */
  #focusRow(id: number, control: string): void {
    focusAfterRender(
      this.#host.nativeElement,
      this.#injector,
      `[data-bill="${id}"] ${control}`,
      '.notice button',
      '.tabs [aria-pressed="true"]',
    );
  }

  /** A lost answer can hide a saved change, so the bills are read again. */
  #failed(problem: ApiProblem, period: string | undefined): void {
    if (problem.code === 'network') this.#changed.notify();
    if (this.#selection.start() === period) this.#problem.set(problem);
  }

  #replace(updated: Bill): void {
    const bills = this.#all();
    if (bills === undefined) return;
    this.#bills.set(bills.map((bill) => (bill.id === updated.id ? updated : bill)));
  }

  #money(minor: number, currency: string): string {
    const exponent = this.#exponents().get(currency);
    return exponent === undefined ? `${minor} ${currency}` : formatMoney(minor, exponent, currency);
  }
}
