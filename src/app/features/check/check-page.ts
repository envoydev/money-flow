import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { WorkbookApi } from '../../core/api/workbook-api';
import { I18n } from '../../core/i18n/i18n';
import { PeriodHeader } from '../../core/period/period-header';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { CHECK_MESSAGES } from './check.messages';

@Component({
  selector: 'app-check-page',
  imports: [PeriodHeader, RouterLink],
  templateUrl: './check-page.html',
  styleUrl: './check-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CheckPage {
  readonly #workbook = inject(WorkbookApi);
  protected readonly selection = injectPeriodSelection();
  protected readonly m = inject(I18n).text(CHECK_MESSAGES);

  readonly #check = resource({
    params: () => this.selection.start(),
    loader: ({ params }) => this.#workbook.check(params),
  });
  protected readonly loaded = computed(() => this.#check.hasValue());
  protected readonly failed = computed(() => this.#check.error() !== undefined);

  protected readonly periodName = this.selection.name;

  protected readonly files = computed(() =>
    (this.#check.hasValue() ? this.#check.value().files : []).map((file) => ({
      ...file,
      total: file.totals.pass + file.totals.fail + file.totals.unverifiable,
    })),
  );
  protected readonly changedInApp = computed(() =>
    this.#check.hasValue() ? this.#check.value().changedInApp : 0,
  );
  protected readonly openCells = computed(() =>
    this.files().reduce((sum, file) => sum + file.openCells, 0),
  );
}
