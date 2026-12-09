import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { PeriodsApi } from '../../core/api/periods-api';
import { NO_BLOCK } from '../../core/api/records-query';
import { injectMoneyNames } from '../../core/api/reference-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { blockTitle } from '../../core/period/period';
import { RecordList } from '../../core/record-list/record-list';
import { injectRecordPages } from '../../core/record-list/record-pages';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { HISTORY_MESSAGES } from './history.messages';

@Component({
  selector: 'app-history-page',
  imports: [MatButtonModule, MatFormFieldModule, MatInputModule, RecordList],
  templateUrl: './history-page.html',
  providers: [provideFormFieldDefaults()],
  styleUrl: './history-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HistoryPage {
  readonly #router = inject(Router);
  readonly #route = inject(ActivatedRoute);
  readonly #periodsApi = inject(PeriodsApi);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(HISTORY_MESSAGES);
  protected readonly money = injectMoneyNames();

  /** The route's ?category, or '' for every category. */
  protected readonly category = toSignal(
    this.#route.queryParamMap.pipe(map((params) => params.get('category') ?? '')),
    { initialValue: '' },
  );
  protected readonly pages = injectRecordPages(() => {
    const category = this.category();
    return category === '' ? {} : { category };
  });

  readonly #names = resource({ loader: () => this.#periodsApi.names() });
  protected readonly categories = computed(() => {
    const names = this.#names.hasValue() ? this.#names.value().blocks : [];
    return [...names, NO_BLOCK].map((name) => ({
      value: name,
      title: blockTitle(name === NO_BLOCK ? null : name, this.#core()),
    }));
  });

  protected choose(category: string): void {
    void this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: { category: category === '' ? null : category },
    });
  }
}
