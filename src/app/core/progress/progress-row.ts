import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** A name, a value (`end`) and a bar; `label` is what a screen reader hears for the bar. */
@Component({
  selector: 'app-progress-row',
  templateUrl: './progress-row.html',
  styleUrl: './progress-row.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProgressRow {
  /** Null draws no bar: there is nothing to measure against. */
  readonly percent = input.required<number | null>();
  readonly label = input.required<string>();
  readonly over = input(false);

  protected readonly filled = computed(() => {
    const percent = this.percent();
    return percent === null ? null : Math.min(100, Math.max(0, percent));
  });
}
