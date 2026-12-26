import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { WorkbookApi } from '../../core/api/workbook-api';
import { EmptyState } from '../../core/empty-state/empty-state';
import { I18n } from '../../core/i18n/i18n';
import { injectReloadOnChange } from '../../core/records-changed';
import { PageHeader } from '../../core/page-header/page-header';
import { injectPeriodSelection } from '../../core/period/period-selection';
import { WORKBOOK_MESSAGES } from './settings.messages';

@Component({
  selector: 'app-workbook-page',
  imports: [EmptyState, MatButtonModule, PageHeader, RouterLink],
  templateUrl: './workbook-page.html',
  styleUrl: './workbook-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkbookPage {
  readonly #workbook = inject(WorkbookApi);
  protected readonly selection = injectPeriodSelection();
  protected readonly m = inject(I18n).text(WORKBOOK_MESSAGES);

  readonly #check = resource({
    params: () => this.selection.start(),
    loader: ({ params }) => this.#workbook.check(params),
  });
  protected readonly loaded = computed(() => this.#check.hasValue());
  protected readonly failed = computed(() => this.#check.error() !== undefined);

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

  constructor() {
    injectReloadOnChange(this.#check);
  }

  protected checkAgain(): void {
    this.#check.reload();
  }
}
