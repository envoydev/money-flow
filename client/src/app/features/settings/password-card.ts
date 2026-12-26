import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { AccountApi } from '../../core/api/account-api';
import { type ApiProblem, asApiProblem, problemMessage } from '../../core/api/api-error';
import { Session } from '../../core/auth/session';
import { CORE_MESSAGES } from '../../core/core.messages';
import { type AlertSource, alertAfterChange } from '../../core/form-alert';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { validateNewPassword } from '../../core/new-password/new-password';
import { NEW_PASSWORD_MESSAGES } from '../../core/new-password/new-password.messages';
import { PASSWORD_MESSAGES } from './account.messages';

const EMPTY = { currentPassword: '', newPassword: '', repeat: '' };

@Component({
  selector: 'app-password-card',
  imports: [FormField, MatButtonModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './password-card.html',
  styleUrl: './account-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PasswordCard {
  readonly #api = inject(AccountApi);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);

  protected readonly m = this.#i18n.text(PASSWORD_MESSAGES);
  protected readonly newM = this.#i18n.text(NEW_PASSWORD_MESSAGES);
  protected readonly user = inject(Session).user;

  readonly #model = signal(EMPTY);
  protected readonly form = form(this.#model, (path) => {
    validate(path.currentPassword, ({ value }) =>
      value() === '' ? { kind: 'blank', message: this.m().currentPasswordBlank } : undefined,
    );
    validateNewPassword(path.newPassword, path.repeat, this.newM);
  });
  protected readonly currentError = computed(() => {
    const state = this.form.currentPassword();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });
  protected readonly newError = computed(() => {
    const state = this.form.newPassword();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });
  protected readonly repeatError = computed(() => {
    const state = this.form.repeat();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });

  readonly #changed = signal(false);
  protected readonly status = computed(() => (this.#changed() ? this.m().changed : ''));
  readonly #problem = linkedSignal<AlertSource<typeof EMPTY>, ApiProblem | undefined>({
    source: () => [this.#model(), undefined],
    computation: alertAfterChange,
  });
  protected readonly error = computed(() => {
    const problem = this.#problem();
    return problem === undefined ? '' : problemMessage(problem, this.#core());
  });

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        this.#problem.set(undefined);
        this.#changed.set(false);
        const { currentPassword, newPassword } = this.#model();
        try {
          await this.#api.changePassword(currentPassword, newPassword);
          this.form().reset({ ...EMPTY });
          this.#changed.set(true);
        } catch (error) {
          this.form().reset({ ...EMPTY });
          this.#problem.set(asApiProblem(error));
        }
        return undefined;
      },
    });
  }
}
