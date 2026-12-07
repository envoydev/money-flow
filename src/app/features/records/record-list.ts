import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injector,
  input,
  output,
  signal,
  viewChild,
  ElementRef,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import type { MoneyRecord } from '../../core/api/api-types';
import { DIRECTION_LABELS } from './directions';
import { formatDay, formatPeriod } from '../../core/dates';
import { formatAmount } from '../../core/money';

interface RecordRow {
  id: number;
  when: string;
  amount: string;
  direction: string;
  label: string | null;
  storage: string | undefined;
  confirmText: string;
  summary: string;
}

function directionText(record: MoneyRecord): string {
  if (record.moveId !== null) return record.amountMinor < 0 ? 'Move out' : 'Move in';
  const label = DIRECTION_LABELS[record.direction];
  return record.amountMinor < 0 ? `${label} (money back)` : label;
}

@Component({
  selector: 'app-record-list',
  imports: [MatButtonModule],
  templateUrl: './record-list.html',
  styleUrl: './record-list.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordList {
  readonly records = input.required<readonly MoneyRecord[]>();
  readonly exponents = input.required<ReadonlyMap<string, number>>();
  readonly storageNames = input<ReadonlyMap<number, string>>(new Map());
  readonly deletingId = input<number | null>(null);
  readonly deleteConfirmed = output<number>();

  protected readonly confirmingId = signal<number | null>(null);
  private readonly confirmButton = viewChild<string, ElementRef<HTMLButtonElement>>(
    'confirmButton',
    { read: ElementRef },
  );
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly rows = computed<RecordRow[]>(() =>
    this.records().map((record) => {
      const exponent = this.exponents().get(record.currency);
      const minor =
        exponent === undefined
          ? String(record.amountMinor)
          : formatAmount(record.amountMinor, exponent);
      const when =
        record.occurredOn === null
          ? formatPeriod(record.periodStart, record.periodEnd)
          : formatDay(record.occurredOn);
      const direction = directionText(record);
      const amount = `${minor} ${record.currency}`;
      return {
        id: record.id,
        when,
        amount,
        direction,
        label: record.label,
        storage: record.storageId === null ? undefined : this.storageNames().get(record.storageId),
        confirmText:
          record.moveId === null ? 'Delete this record?' : 'Delete this move (both sides)?',
        summary: `${direction} ${amount} ${when}`,
      };
    }),
  );

  protected askToDelete(id: number): void {
    this.confirmingId.set(id);
    afterNextRender(() => this.confirmButton()?.nativeElement.focus(), {
      injector: this.#injector,
    });
  }

  protected cancel(id: number): void {
    this.confirmingId.set(null);
    afterNextRender(
      () =>
        this.#host.nativeElement
          .querySelector<HTMLButtonElement>(`[data-delete-for="${id}"]`)
          ?.focus(),
      { injector: this.#injector },
    );
  }

  protected confirm(id: number): void {
    this.confirmingId.set(null);
    this.deleteConfirmed.emit(id);
  }
}
