import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import type { PeriodSummary } from '../api/api-types';
import { CORE_MESSAGES } from '../core.messages';
import { I18n } from '../i18n/i18n';
import { Icon } from '../icon/icon';
import { nextIcon, previousIcon } from '../icon/icons';
import { periodRange, periodTitle } from './period';
import { PERIOD_HEADER_MESSAGES } from './period-header.messages';

@Component({
  selector: 'app-period-header',
  imports: [Icon, MatButtonModule, RouterLink],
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

  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(PERIOD_HEADER_MESSAGES);
  protected readonly previousIcon = previousIcon;
  protected readonly nextIcon = nextIcon;

  protected readonly title = computed(() => periodTitle(this.start(), this.#core()));
  protected readonly range = computed(() => {
    const found = this.periods().find((period) => period.start === this.start());
    return found ? periodRange(found.start, found.end, this.#core()) : '';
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
