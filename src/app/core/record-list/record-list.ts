import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MoneyRecord } from '../api/api-types';
import { CORE_MESSAGES, type CoreMessages } from '../core.messages';
import { formatDay } from '../dates';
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
  readonly direction: string;
  readonly category: string;
  readonly notPaid: boolean;
  readonly label: string | null;
  readonly labels: readonly string[];
  readonly storage: string | undefined;
}

function directionText(record: MoneyRecord, core: CoreMessages, m: ListMessages): string {
  if (record.moveId !== null) return record.amountMinor < 0 ? m.moveOut : m.moveIn;
  const label = core.directions[record.direction];
  return record.amountMinor < 0 ? m.moneyBack(label) : label;
}

/** Money out of the household is negative, money in positive; other directions keep no sign. */
function signedMinor(record: MoneyRecord): number | undefined {
  if (record.moveId !== null) return undefined;
  if (record.direction === 'spend') return -record.amountMinor;
  return record.direction === 'income' ? record.amountMinor : undefined;
}

function amountOf(
  record: MoneyRecord,
  exponent: number | undefined,
): Pick<RecordRow, 'amount' | 'tone'> {
  const signed = signedMinor(record);
  const minor = signed ?? record.amountMinor;
  const digits = exponent === undefined ? String(minor) : formatAmount(minor, exponent);
  const amount = `${signed !== undefined && signed > 0 ? '+' : ''}${digits} ${record.currency}`;
  if (signed === undefined || signed === 0) return { amount, tone: 'none' };
  return { amount, tone: signed > 0 ? 'income' : 'spend' };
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
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(RECORD_LIST_MESSAGES);

  protected readonly rows = computed<RecordRow[]>(() => {
    const core = this.#core();
    const m = this.m();
    return this.records().map((record) => ({
      id: record.id,
      when: record.occurredOn === null ? m.noDay : formatDay(record.occurredOn, core),
      period: periodTitle(record.periodStart, core),
      ...amountOf(record, this.exponents().get(record.currency)),
      direction: directionText(record, core, m),
      category: blockTitle(record.category, core),
      notPaid: record.direction === 'planned',
      label: record.label,
      labels: record.labels,
      storage: record.storageId === null ? undefined : this.storageNames().get(record.storageId),
    }));
  });
}
