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
import { ReferenceApi, exponentsOf } from '../../core/api/reference-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { formatDay, localToday } from '../../core/dates';
import { focusAfterRender } from '../../core/focus';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { overdueIcon, paidIcon, setAsideIcon, toPayIcon } from '../../core/icon/icons';
import { formatMoney } from '../../core/money';
import { PageHeader } from '../../core/page-header/page-header';
import { blockTitle } from '../../core/period/period';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { injectReloadOnChange } from '../../core/records-changed';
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
  imports: [EmptyState, Icon, MatButtonModule, MatFormFieldModule, MatInputModule, PageHeader],
  templateUrl: './bills-page.html',
  styleUrl: './bills-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BillsPage {
  readonly #billsApi = inject(BillsApi);
  readonly #referenceApi = inject(ReferenceApi);
  readonly #addOpener = inject(AddOpener);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #selection = injectPeriodSelection();

  readonly #bills = resource({
    params: () => this.#selection.start(),
    loader: ({ params }) => this.#billsApi.listBills(params, localToday()),
  });
  readonly #currencies = resource({ loader: () => this.#referenceApi.currencies() });
  readonly #storages = resource({ loader: () => this.#referenceApi.storages() });

  protected readonly m = this.#i18n.text(BILLS_MESSAGES);
  protected readonly selectedTab = signal<TabKey>('all');
  /** The row that asks for its account; another period closes it. */
  protected readonly paying = linkedSignal<string | undefined, number | null>({
    source: () => this.#selection.start(),
    computation: () => null,
  });
  protected readonly accountId = signal('');
  protected readonly busy = signal(false);
  protected readonly notice = linkedSignal<string | undefined, PaidNotice | null>({
    source: () => this.#selection.start(),
    computation: () => null,
  });
  readonly #problem = signal<ApiProblem | undefined>(undefined);

  readonly #all = computed(() => (this.#bills.hasValue() ? this.#bills.value() : undefined));
  protected readonly loaded = computed(() => this.#all() !== undefined);
  protected readonly loadFailed = computed(() => this.#bills.error() !== undefined);
  protected readonly isEmpty = computed(() => this.#all()?.length === 0);
  protected readonly error = computed(() => {
    const problem = this.#problem();
    return problem === undefined ? '' : problemMessage(problem, this.#core());
  });

  readonly #exponents = computed(() =>
    exponentsOf(this.#currencies.hasValue() ? this.#currencies.value().items : []),
  );
  protected readonly accounts = computed(() =>
    this.#storages.hasValue() ? this.#storages.value().items.filter((s) => !s.archived) : [],
  );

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
        name: bill.label ?? blockTitle(bill.category, this.#core()),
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
    return [...byCurrency].map(([currency, minor]) => this.#money(minor, currency));
  });

  constructor() {
    injectReloadOnChange(this.#bills);
  }

  protected select(tab: TabKey): void {
    this.selectedTab.set(tab);
  }

  protected openAdd(): void {
    this.#addOpener.open({
      tab: 'spend',
      category: BILL_CATEGORY,
      period: this.#selection.start(),
      notPaid: true,
    });
  }

  protected startPay(bill: Bill): void {
    this.#problem.set(undefined);
    this.notice.set(null);
    const first = this.accounts()[0];
    if (first === undefined) {
      void this.#pay(bill, undefined);
      return;
    }
    this.accountId.set(String(first.id));
    this.paying.set(bill.id);
    this.#focusRow(bill.id, 'select');
  }

  protected cancelPay(bill: Bill): void {
    this.paying.set(null);
    this.#focusRow(bill.id, '.pay');
  }

  protected chooseAccount(event: Event): void {
    if (event.target instanceof HTMLSelectElement) this.accountId.set(event.target.value);
  }

  protected undoNotice(): void {
    const bill = this.#all()?.find((b) => b.id === this.notice()?.id);
    if (bill !== undefined) void this.undo(bill);
  }

  protected confirmPay(event: Event, bill: Bill): void {
    event.preventDefault();
    const chosen = this.accountId();
    void this.#pay(bill, chosen === '' ? undefined : Number(chosen));
  }

  protected async undo(bill: Bill): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.#problem.set(undefined);
    const period = this.#selection.start();
    try {
      const updated = await this.#billsApi.undoPayment(bill.id, localToday());
      if (this.#selection.start() !== period) return;
      this.#replace(updated);
      if (this.notice()?.id === bill.id) this.notice.set(null);
      this.#focusRow(bill.id, '.pay');
    } catch (error) {
      this.#problem.set(asApiProblem(error));
    } finally {
      this.busy.set(false);
    }
  }

  async #pay(bill: Bill, storageId: number | undefined): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    const period = this.#selection.start();
    try {
      const paidOn = localToday();
      const updated = await this.#billsApi.pay(
        bill.id,
        storageId === undefined ? { paidOn } : { paidOn, storageId },
      );
      if (this.#selection.start() !== period) return;
      this.#replace(updated);
      this.paying.set(null);
      this.notice.set({
        id: bill.id,
        name: bill.label ?? blockTitle(bill.category, this.#core()),
      });
      this.#focusRow(bill.id, '.undo');
    } catch (error) {
      this.#problem.set(asApiProblem(error));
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

  /** Writing to a list that still loads would cancel the load, so then the load brings the change. */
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
