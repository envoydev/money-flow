import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { FormField, form, submit } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { asApiProblem, problemMessage, type ApiProblem } from '../../core/api/api-error';
import type { Settings } from '../../core/api/api-types';
import { PeriodsApi } from '../../core/api/periods-api';
import { type AlertSource, alertAfterChange } from '../../core/form-alert';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';

const DAYS = Array.from({ length: 28 }, (_, index) => String(index + 1));

@Component({
  selector: 'app-settings-page',
  imports: [FormField, MatButtonModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './settings-page.html',
  styleUrl: './settings-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsPage {
  readonly #api = inject(PeriodsApi);
  readonly #settings = resource({ loader: () => this.#api.settings() });

  protected readonly days = DAYS;
  protected readonly loaded = computed(() => this.#settings.hasValue());
  protected readonly loadFailed = computed(() => this.#settings.error() !== undefined);

  readonly #model = linkedSignal<Settings | undefined, { day: string }>({
    source: () => (this.#settings.hasValue() ? this.#settings.value() : undefined),
    computation: (settings) => ({ day: String(settings?.periodStartDay ?? 16) }),
  });
  protected readonly form = form(this.#model);

  readonly #problem = linkedSignal<AlertSource<{ day: string }>, ApiProblem | undefined>({
    source: () => [this.#model(), undefined],
    computation: alertAfterChange,
  });
  protected readonly saved = signal('');
  protected readonly error = computed(() => {
    const problem = this.#problem();
    return problem === undefined ? '' : problemMessage(problem);
  });

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        this.#problem.set(undefined);
        this.saved.set('');
        try {
          const change = await this.#api.saveSettings(Number(this.#model().day));
          this.saved.set(`Saved. ${change.recordsMoved} records moved to a new period.`);
        } catch (error) {
          this.#problem.set(asApiProblem(error));
        }
        return undefined;
      },
    });
  }
}
