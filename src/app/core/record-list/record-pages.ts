import { computed, inject, linkedSignal, resource, signal, type Signal } from '@angular/core';
import type { MoneyRecord, RecordPage } from '../api/api-types';
import { asApiProblem, problemMessage, type ApiProblem } from '../api/api-error';
import { CORE_MESSAGES } from '../core.messages';
import { I18n } from '../i18n/i18n';
import { RecordsQuery, type RecordsFilter } from '../api/records-query';

export interface RecordPages {
  readonly records: Signal<readonly MoneyRecord[]>;
  readonly loaded: Signal<boolean>;
  readonly failed: Signal<boolean>;
  readonly hasMore: Signal<boolean>;
  readonly loadingMore: Signal<boolean>;
  /** The first page is being read. */
  readonly isLoading: Signal<boolean>;
  readonly moreError: Signal<string>;
  showMore(): Promise<void>;
  /** Asks for the first page again, for a list a saved record may have changed. */
  reload(): boolean;
}

interface More {
  readonly items: readonly MoneyRecord[];
  readonly cursor: string | null;
  readonly problem: ApiProblem | undefined;
}

/** Records for a filter, 50 at a time; a new filter starts again from the first page. */
export function injectRecordPages(filter: () => RecordsFilter | undefined): RecordPages {
  const query = inject(RecordsQuery);
  const core = inject(I18n).text(CORE_MESSAGES);
  const first = resource({ params: filter, loader: ({ params }) => query.listRecords(params) });
  const firstPage = computed<RecordPage | undefined>(() =>
    first.hasValue() ? first.value() : undefined,
  );
  const more = linkedSignal<RecordPage | undefined, More>({
    source: firstPage,
    computation: (page) => ({ items: [], cursor: page?.nextCursor ?? null, problem: undefined }),
  });
  const loadingMore = signal(false);

  return {
    records: computed(() => [...(firstPage()?.items ?? []), ...more().items]),
    loaded: computed(() => firstPage() !== undefined),
    failed: computed(() => first.error() !== undefined),
    hasMore: computed(() => more().cursor !== null),
    loadingMore,
    isLoading: first.isLoading,
    moreError: computed(() => {
      const problem = more().problem;
      return problem === undefined ? '' : problemMessage(problem, core());
    }),
    reload: () => first.reload(),
    async showMore(): Promise<void> {
      const params = filter();
      const cursor = more().cursor;
      const from = firstPage();
      if (params === undefined || cursor === null || loadingMore()) return;
      loadingMore.set(true);
      try {
        const page = await query.listRecords({ ...params, cursor });
        // A page asked for under another filter belongs to a list no longer shown.
        if (firstPage() !== from) return;
        more.update((current) => ({
          items: [...current.items, ...page.items],
          cursor: page.nextCursor,
          problem: undefined,
        }));
      } catch (error) {
        if (firstPage() !== from) return;
        more.update((current) => ({ ...current, problem: asApiProblem(error) }));
      } finally {
        loadingMore.set(false);
      }
    },
  };
}
