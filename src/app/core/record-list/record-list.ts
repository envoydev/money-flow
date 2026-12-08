import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MoneyRecord } from '../api/api-types';
import { formatDay } from '../dates';
import { DIRECTION_LABELS } from '../directions';
import { formatAmount } from '../money';
import { periodTitle } from '../period/period';

interface RecordRow {
  readonly id: number;
  readonly when: string;
  readonly period: string;
  readonly amount: string;
  readonly direction: string;
  readonly notPaid: boolean;
  readonly label: string | null;
  readonly labels: readonly string[];
  readonly storage: string | undefined;
}

function directionText(record: MoneyRecord): string {
  if (record.moveId !== null) return record.amountMinor < 0 ? 'Move out' : 'Move in';
  const label = DIRECTION_LABELS[record.direction];
  return record.amountMinor < 0 ? `${label} (money back)` : label;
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

  protected readonly rows = computed<RecordRow[]>(() =>
    this.records().map((record) => {
      const exponent = this.exponents().get(record.currency);
      const minor =
        exponent === undefined
          ? String(record.amountMinor)
          : formatAmount(record.amountMinor, exponent);
      return {
        id: record.id,
        when: record.occurredOn === null ? 'no day' : formatDay(record.occurredOn),
        period: periodTitle(record.periodStart),
        amount: `${minor} ${record.currency}`,
        direction: directionText(record),
        notPaid: record.direction === 'planned',
        label: record.label,
        labels: record.labels,
        storage: record.storageId === null ? undefined : this.storageNames().get(record.storageId),
      };
    }),
  );
}
