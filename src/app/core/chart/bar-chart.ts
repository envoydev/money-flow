import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** A bar colour role; each maps to a chart token that is validated on light and dark. */
export type BarTone = 'in' | 'out';

export interface BarSeries {
  readonly name: string;
  readonly tone: BarTone;
}

export interface BarValue {
  /** Minor units or any one unit; a value of zero or less draws no bar. */
  readonly amount: number;
  /** The value as the person reads it, for the tooltip, the label and the table. */
  readonly text: string;
}

export interface BarGroup {
  readonly label: string;
  /** One value per series, in the order of `series`. */
  readonly values: readonly BarValue[];
}

/** Above this many groups a phone shows every second label, so none touch. */
const DENSE_GROUPS = 8;
const TICK_FRACTIONS = [1, 0.5, 0] as const;

/**
 * Paired bars per group, such as in and out per period.
 * Inputs: `series` (the legend), `groups` (one bar per series in each), `caption` (names the chart),
 * `axisText` (formats the value axis; the default prints the number).
 */
@Component({
  selector: 'app-bar-chart',
  templateUrl: './bar-chart.html',
  styleUrl: './bar-chart.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.dense]': 'dense()' },
})
export class BarChart {
  readonly series = input.required<readonly BarSeries[]>();
  readonly groups = input.required<readonly BarGroup[]>();
  readonly caption = input.required<string>();
  readonly axisText = input<(amount: number) => string>(String);

  protected readonly dense = computed(() => this.groups().length > DENSE_GROUPS);
  protected readonly largest = computed(() =>
    Math.max(0, ...this.groups().flatMap((group) => group.values.map((value) => value.amount))),
  );
  protected readonly ticks = computed(() =>
    TICK_FRACTIONS.map((fraction) => this.axisText()(Math.round(this.largest() * fraction))),
  );
  protected readonly columns = computed(() =>
    this.groups().map((group) => ({
      label: group.label,
      description: `${group.label}: ${group.values
        .map((value, index) => `${this.series()[index]?.name ?? ''} ${value.text}`)
        .join(', ')}`,
      bars: group.values.map((value, index) => ({
        tone: this.series()[index]?.tone ?? 'in',
        text: value.text,
        height: this.largest() > 0 && value.amount > 0 ? (value.amount / this.largest()) * 100 : 0,
      })),
    })),
  );
}
