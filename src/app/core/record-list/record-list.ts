import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MoneyRecord } from '../api/api-types';
import { CORE_MESSAGES, type CoreMessages } from '../core.messages';
import { formatDay } from '../dates';
import { flowOf } from '../flow';
import { I18n } from '../i18n/i18n';
import { formatAmount } from '../money';
import { blockTitle, periodTitle } from '../period/period';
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
  readonly category: string;
  readonly notPaid: boolean;
  readonly notCounted: boolean;
  readonly label: string | null;
  readonly labels: readonly string[];
  readonly storage: string | undefined;
}

function kindText(record: MoneyRecord, core: CoreMessages, m: ListMessages): string {
  if (record.moveId !== null) return record.amountMinor < 0 ? m.moveOut : m.moveIn;
  const label = core.directions[record.direction];
  const isRefund = record.direction === 'spend' && record.amountMinor < 0;
  return isRefund ? m.moneyBack(label) : label;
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
  imports: [RouterLink],
  templateUrl: './record-list.html',
  styleUrl: './record-list.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordList {
  readonly records = input.required<readonly MoneyRecord[]>();
  readonly exponents = input.required<ReadonlyMap<string, number>>();
  readonly storageNames = input.required<ReadonlyMap<number, string>>();
  /** Name each record's period beside its day, for a list that spans periods. */
  readonly showPeriod = input(false);

  readonly #i18n = inject(I18n);
  protected readonly core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(RECORD_LIST_MESSAGES);

  protected readonly rows = computed<RecordRow[]>(() => {
    const core = this.core();
    const m = this.m();
    return this.records().map((record) => ({
      id: record.id,
      when: record.occurredOn === null ? m.noDay : formatDay(record.occurredOn, core),
      period: periodTitle(record.periodStart, core),
      amount: amountText(record, this.exponents().get(record.currency)),
      tone: toneOf(record),
      flow: core.flows[flowOf(record.direction, record.amountMinor)],
      kind: kindText(record, core, m),
      category: blockTitle(record.category, core),
      notPaid: record.direction === 'planned',
      notCounted: !record.counted,
      label: record.label,
      labels: record.labels,
      storage: record.storageId === null ? undefined : this.storageNames().get(record.storageId),
    }));
  });
}
