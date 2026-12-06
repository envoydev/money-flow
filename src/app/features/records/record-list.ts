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
import type { MoneyRecord } from '../../core/api/api-types';
import { DIRECTION_LABELS } from './directions';
import { formatMinor } from './money';

interface RecordRow {
  id: number;
  when: string;
  amount: string;
  direction: string;
  label: string | null;
  summary: string;
}

@Component({
  selector: 'app-record-list',
  templateUrl: './record-list.html',
  styleUrl: './record-list.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RecordList {
  readonly records = input.required<readonly MoneyRecord[]>();
  readonly exponents = input.required<ReadonlyMap<string, number>>();
  readonly deletingId = input<number | null>(null);
  readonly deleteConfirmed = output<number>();

  protected readonly confirmingId = signal<number | null>(null);
  private readonly confirmButton = viewChild<ElementRef<HTMLButtonElement>>('confirmButton');
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly rows = computed<RecordRow[]>(() =>
    this.records().map((record) => {
      const exponent = this.exponents().get(record.currency);
      const minor =
        exponent === undefined
          ? String(record.amountMinor)
          : formatMinor(record.amountMinor, exponent);
      const when = record.occurredOn ?? `${record.periodStart} - ${record.periodEnd}`;
      const direction = DIRECTION_LABELS[record.direction];
      const amount = `${minor} ${record.currency}`;
      return {
        id: record.id,
        when,
        amount,
        direction,
        label: record.label,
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
