import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { IconDefinition } from '@fortawesome/free-solid-svg-icons';
import type { MoneyRecord } from '../api/api-types';
import { CategoryName } from '../category-name/category-name';
import { CORE_MESSAGES, type CoreMessages } from '../core.messages';
import { formatDay } from '../dates';
import { Icon } from '../icon/icon';
import { categoryIcon } from '../icon/icons';
import { NO_PICKED_ICONS, type PickedIcons } from '../icon/picked-icons';
import { flowOf } from '../flow';
import { I18n } from '../i18n/i18n';
import { LocalDay } from '../local-day';
import { formatAmount } from '../money';
import { periodTitle } from '../period/period';
import { categoryTitle, type NameTexts } from '../category-name/category-text';
import { labelTitle } from '../category-name/label-text';
import { ShownNames } from '../category-name/shown-names';
import { RECORD_LIST_MESSAGES } from './record-list.messages';

type ListMessages = (typeof RECORD_LIST_MESSAGES)['en'];
type AmountTone = 'income' | 'spend' | 'none';

interface RecordRow {
  readonly id: number;
  readonly when: string;
  readonly period: string;
  readonly amount: string;
  readonly tone: AmountTone;
  readonly flow: string;
  readonly kind: string;
  readonly categoryName: string | null;
  readonly icon: IconDefinition;
  /** The note when there is one, else the category's shown name. */
  readonly title: string;
  readonly status: string | undefined;
  readonly overdue: boolean;
  readonly leftOut: string | undefined;
  readonly note: string | null;
  readonly labels: readonly { readonly name: string; readonly title: string }[];
  readonly storage: string | undefined;
  readonly storageGuessed: boolean;
}

function kindText(record: MoneyRecord, core: CoreMessages, m: ListMessages): string {
  if (record.moveId !== null) return record.amountMinor < 0 ? m.moveOut : m.moveIn;
  const isRefund = record.direction === 'spend' && record.amountMinor < 0;
  return isRefund ? m.refund : core.directions[record.direction];
}

function isOverdue(record: MoneyRecord, today: string): boolean {
  return record.direction === 'planned' && record.occurredOn !== null && record.occurredOn < today;
}

function statusOf(record: MoneyRecord, today: string, m: ListMessages): string | undefined {
  if (record.direction !== 'planned') return undefined;
  return isOverdue(record, today) ? m.overdue : m.toPay;
}

/** The amount with no sign: the type names the way the money went. */
function amountText(record: MoneyRecord, exponent: number | undefined): string {
  const minor = Math.abs(record.amountMinor);
  const digits = exponent === undefined ? String(minor) : formatAmount(minor, exponent);
  return `${digits} ${record.currency}`;
}

/** Only an income and a spend change what the household has, so only they take a colour. */
function toneOf(record: MoneyRecord): AmountTone {
  if (record.moveId !== null) return 'none';
  if (record.direction !== 'spend' && record.direction !== 'income') return 'none';
  return flowOf(record.direction, record.amountMinor) === 'deposit' ? 'income' : 'spend';
}

@Component({
  selector: 'app-record-list',
  imports: [CategoryName, Icon, RouterLink],
  templateUrl: './record-list.html',
  styleUrl: './record-list.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordList {
  readonly records = input.required<readonly MoneyRecord[]>();
  readonly exponents = input.required<ReadonlyMap<string, number>>();
  readonly storageNames = input.required<ReadonlyMap<number, string>>();
  readonly icons = input<PickedIcons>(NO_PICKED_ICONS);
  /** Name each record's period beside its day, for a list that spans periods. */
  readonly showPeriod = input(false);

  readonly #i18n = inject(I18n);
  readonly #nameTexts = inject(ShownNames).texts;
  protected readonly core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(RECORD_LIST_MESSAGES);

  readonly #today = inject(LocalDay).day;

  protected readonly rows = computed<RecordRow[]>(() => {
    const core = this.core();
    const m = this.m();
    const today = this.#today();
    const names = this.#nameTexts();
    return this.records().map((record) => ({
      id: record.id,
      when: record.occurredOn === null ? m.noDay : formatDay(record.occurredOn, core),
      period: periodTitle(record.periodStart, core),
      amount: amountText(record, this.exponents().get(record.currency)),
      tone: toneOf(record),
      flow: core.flows[flowOf(record.direction, record.amountMinor)],
      kind: kindText(record, core, m),
      categoryName: record.category,
      icon: categoryIcon(
        record.category,
        record.categoryKind,
        this.icons().get(record.category ?? ''),
      ),
      title: record.note ?? categoryTitle(record.category, names),
      status: statusOf(record, today, m),
      overdue: isOverdue(record, today),
      leftOut: record.cameBack ? core.cameBack : record.counted ? undefined : core.notCounted,
      note: record.note,
      labels: record.labels.map((name) => ({ name, title: labelTitle(name, names) })),
      storage: this.#paidFrom(record, names),
      storageGuessed: record.storageGuessed,
    }));
  });

  /** The account, or the saving that paid where the category does not name it already. */
  #paidFrom(record: MoneyRecord, names: NameTexts): string | undefined {
    if (record.storageId !== null) return this.storageNames().get(record.storageId);
    return record.saving === null || record.saving === record.category
      ? undefined
      : categoryTitle(record.saving, names);
  }
}
