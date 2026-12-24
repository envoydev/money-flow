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
import { RouterLink } from '@angular/router';
import { asApiProblem, problemMessage, type ApiProblem } from '../../core/api/api-error';
import type { Settings } from '../../core/api/api-types';
import { PeriodsApi } from '../../core/api/periods-api';
import { WorkbookApi } from '../../core/api/workbook-api';
import { Session } from '../../core/auth/session';
import { type AlertSource, alertAfterChange } from '../../core/form-alert';
import { CORE_MESSAGES } from '../../core/core.messages';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { LanguageSwitch } from '../../core/i18n/language-switch';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { PageHeader } from '../../core/page-header/page-header';
import { Theme, type ThemeMode } from '../../core/theme/theme';
import { EmailCard } from './email-card';
import { PasswordCard } from './password-card';
import { SETTINGS_MESSAGES } from './settings.messages';

const DAYS = Array.from({ length: 28 }, (_, index) => String(index + 1));
const THEME_MODES: readonly ThemeMode[] = ['system', 'light', 'dark'];

@Component({
  selector: 'app-settings-page',
  imports: [
    EmailCard,
    FormField,
    LanguageSwitch,
    LoadFailed,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    PageHeader,
    PasswordCard,
    RouterLink,
  ],
  providers: [provideFormFieldDefaults()],
  templateUrl: './settings-page.html',
  styleUrl: './settings-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsPage {
  readonly #api = inject(PeriodsApi);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(SETTINGS_MESSAGES);
  readonly #settings = resource({ loader: () => this.#api.settings() });

  protected readonly user = inject(Session).user;
  readonly #theme = inject(Theme);
  protected readonly themeModes = THEME_MODES;
  protected readonly themeMode = this.#theme.mode;
  readonly #workbook = inject(WorkbookApi);
  readonly #openCells = resource({ loader: () => this.#workbook.unsettled('open') });
  /** The first page only, so a full page reads '50+'. Empty until it loads. */
  protected readonly openCellCount = computed(() => {
    if (!this.#openCells.hasValue()) return '';
    const { items, nextCursor } = this.#openCells.value();
    return `${items.length}${nextCursor === null ? '' : '+'}`;
  });
  protected readonly openCellsFailed = computed(() => this.#openCells.error() !== undefined);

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
  /** How many records the last save moved, or undefined before a save. */
  readonly #moved = signal<number | undefined>(undefined);
  protected readonly saved = computed(() => {
    const moved = this.#moved();
    return moved === undefined ? '' : this.m().saved(moved);
  });
  protected readonly error = computed(() => {
    const problem = this.#problem();
    return problem === undefined ? '' : problemMessage(problem, this.#core());
  });

  protected retryOpenCells(): void {
    this.#openCells.reload();
  }

  protected chooseTheme(mode: ThemeMode): void {
    this.#theme.setMode(mode);
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        this.#problem.set(undefined);
        this.#moved.set(undefined);
        try {
          const change = await this.#api.saveSettings(Number(this.#model().day));
          this.#moved.set(change.recordsMoved);
        } catch (error) {
          this.#problem.set(asApiProblem(error));
        }
        return undefined;
      },
    });
  }
}
