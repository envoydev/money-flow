import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormField, FormRoot, form, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { AccountApi } from '../../core/api/account-api';
import { type ApiProblem, asApiProblem, problemMessage } from '../../core/api/api-error';
import { Session } from '../../core/auth/session';
import { CORE_MESSAGES } from '../../core/core.messages';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { LoginScreen } from './login-screen';
import { FORGOT_MESSAGES } from './login.messages';

@Component({
  selector: 'app-forgot-page',
  imports: [
    FormField,
    FormRoot,
    LoginScreen,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    RouterLink,
  ],
  providers: [provideFormFieldDefaults()],
  templateUrl: './forgot-page.html',
  styleUrl: './login-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ForgotPage {
  readonly #api = inject(AccountApi);
  readonly #i18n = inject(I18n);
  protected readonly user = inject(Session).user;
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(FORGOT_MESSAGES);

  readonly #model = signal({ email: '' });
  readonly #problem = signal<ApiProblem | 'blank' | undefined>(undefined);
  readonly #answered = signal(false);

  protected readonly form = form(
    this.#model,
    (path) => {
      validate(path.email, ({ value }) => (value().trim() === '' ? { kind: 'blank' } : undefined));
    },
    {
      submission: {
        action: async () => {
          this.#start();
          try {
            await this.#api.askForReset(this.#model().email.trim(), this.#i18n.lang());
            this.form().reset({ email: '' });
            this.#answered.set(true);
          } catch (error) {
            this.#problem.set(asApiProblem(error));
          }
        },
        onInvalid: () => {
          this.#start();
          this.#problem.set('blank');
        },
      },
    },
  );

  protected readonly answer = computed(() => (this.#answered() ? this.m().answer : ''));
  protected readonly errorText = computed(() => {
    const problem = this.#problem();
    if (problem === 'blank') return this.m().emailBlank;
    return problem ? problemMessage(problem, this.#core()) : undefined;
  });

  #start(): void {
    this.#problem.set(undefined);
    this.#answered.set(false);
  }
}
