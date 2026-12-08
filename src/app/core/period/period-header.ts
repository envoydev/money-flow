import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import type { PeriodSummary } from '../api/api-types';
import { periodRange, periodTitle } from './period';

@Component({
  selector: 'app-period-header',
  imports: [MatButtonModule, RouterLink],
  templateUrl: './period-header.html',
  styleUrl: './period-header.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PeriodHeader {
  /** Newest first, as the API lists them. */
  readonly periods = input.required<readonly PeriodSummary[]>();
  readonly start = input.required<string>();
  /** The page's route, as a string or a router link array. */
  readonly path = input.required<string | readonly string[]>();

  protected readonly title = computed(() => periodTitle(this.start()));
  protected readonly range = computed(() => {
    const found = this.periods().find((period) => period.start === this.start());
    return found ? periodRange(found.start, found.end) : '';
  });
  protected readonly previous = computed(() =>
    this.periods().find((period) => period.start < this.start()),
  );
  protected readonly next = computed(() =>
    this.periods()
      .filter((period) => period.start > this.start())
      .at(-1),
  );
}
