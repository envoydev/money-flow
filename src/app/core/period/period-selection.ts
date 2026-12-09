import { computed, inject, resource, type ResourceRef, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import type { PeriodList, PeriodSummary } from '../api/api-types';
import { PeriodsApi } from '../api/periods-api';
import { CORE_MESSAGES } from '../core.messages';
import { localToday } from '../dates';
import { I18n } from '../i18n/i18n';
import { periodRange, periodTitle, selectedStart } from './period';

export interface PeriodSelection {
  readonly list: ResourceRef<PeriodList | undefined>;
  readonly periods: Signal<readonly PeriodSummary[]>;
  /** Undefined until it is known; a page loads nothing for the period before then. */
  readonly start: Signal<string | undefined>;
  /** 'November 2026, 16 Nov - 15 Dec', or the title alone for a period the list lacks. */
  readonly name: Signal<string>;
}

/** The period a page shows, from ?period or ?month, else the period that holds the local today. */
export function injectPeriodSelection(): PeriodSelection {
  const api = inject(PeriodsApi);
  const core = inject(I18n).text(CORE_MESSAGES);
  const query = toSignal(inject(ActivatedRoute).queryParamMap);
  const list = resource({ loader: () => api.periods(localToday()) });
  const loaded = computed(() => (list.hasValue() ? list.value() : undefined));
  const periods = computed(() => loaded()?.periods ?? []);
  const start = computed(() =>
    selectedStart({ period: query()?.get('period'), month: query()?.get('month') }, loaded()),
  );
  const name = computed(() => {
    const at = start();
    if (at === undefined) return '';
    const found = periods().find((period) => period.start === at);
    const m = core();
    return found
      ? `${periodTitle(at, m)}, ${periodRange(found.start, found.end, m)}`
      : periodTitle(at, m);
  });
  return { list, periods, start, name };
}
