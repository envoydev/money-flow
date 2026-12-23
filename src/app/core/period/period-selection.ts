import { computed, inject, resource, type ResourceRef, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import type { PeriodList, PeriodSummary } from '../api/api-types';
import { PeriodsApi } from '../api/periods-api';
import { CORE_MESSAGES } from '../core.messages';
import { I18n } from '../i18n/i18n';
import { lastValue } from '../last-value';
import { LocalDay } from '../local-day';
import { injectReloadOnChange } from '../records-changed';
import { periodRange, periodTitle, selectedStart } from './period';

export interface PeriodSelection {
  readonly list: ResourceRef<PeriodList | undefined>;
  readonly periods: Signal<readonly PeriodSummary[]>;
  /** Undefined until it is known; a page loads nothing for the period before then. */
  readonly start: Signal<string | undefined>;
  /** The shown period when it is not today's; a named one counts while today's is still unknown. */
  readonly elsewhere: Signal<string | undefined>;
  /** 'November 2026, 16 Nov - 15 Dec', or the title alone for a period the list lacks. */
  readonly name: Signal<string>;
}

const selections = new WeakMap<ActivatedRoute, PeriodSelection>();

/**
 * The period a page shows, from ?period or ?month, else the period that holds the local today.
 * A page and its header share one selection (one /api/periods request) because both inject
 * the same route; a new visit to the page is a new route, so its list is read again.
 * The first caller sets `enabled`: a header of a page with no period reads nothing.
 */
export function injectPeriodSelection(enabled: () => boolean = () => true): PeriodSelection {
  const route = inject(ActivatedRoute);
  const shared = selections.get(route);
  if (shared) return shared;
  const created = createSelection(route, enabled);
  selections.set(route, created);
  return created;
}

function createSelection(route: ActivatedRoute, enabled: () => boolean): PeriodSelection {
  const api = inject(PeriodsApi);
  const core = inject(I18n).text(CORE_MESSAGES);
  const query = toSignal(route.queryParamMap);
  const today = inject(LocalDay).day;
  const list = resource({
    params: () => (enabled() ? today() : undefined),
    loader: ({ params }) => api.periods(params),
  });
  injectReloadOnChange(list);
  // No key: a later day's list is the same list, only newer.
  const loaded = lastValue(list);
  const periods = computed(() => {
    const value = loaded();
    return value ? withCurrent(value) : [];
  });
  const start = computed(() =>
    selectedStart(
      { period: query()?.get('period') ?? null, month: query()?.get('month') ?? null },
      loaded(),
    ),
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
  const elsewhere = computed(() => (start() === loaded()?.current.start ? undefined : start()));
  return { list, periods, start, elsewhere, name };
}

/** The server lists the periods that hold something; today's must be there before its first record. */
function withCurrent({ periods, current }: PeriodList): readonly PeriodSummary[] {
  if (periods.some((period) => period.start === current.start)) return periods;
  return [...periods, { ...current, records: 0 }].sort((a, b) => b.start.localeCompare(a.start));
}
