import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormField, FormRoot, form } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccountApi } from '../../core/api/account-api';
import { type ApiProblem, asApiProblem, problemMessage } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth';
import { Session } from '../../core/auth/session';
import { CORE_MESSAGES } from '../../core/core.messages';
import { focusAfterRenderIfLost } from '../../core/focus';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { validateNewPassword } from '../../core/new-password/new-password';
import { NEW_PASSWORD_MESSAGES } from '../../core/new-password/new-password.messages';
import { LoginScreen } from './login-screen';
import { RESET_MESSAGES } from './login.messages';

const EMPTY = { newPassword: '', repeat: '' };

@Component({
  selector: 'app-reset-page',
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
  templateUrl: './reset-page.html',
  styleUrl: './login-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResetPage {
  readonly #api = inject(AccountApi);
  readonly #auth = inject(AuthService);
  readonly #session = inject(Session);
  readonly #router = inject(Router);
  readonly #route = inject(ActivatedRoute);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(RESET_MESSAGES);
  protected readonly newM = this.#i18n.text(NEW_PASSWORD_MESSAGES);

  /** Empty for a link that has no token or does not work any more. */
  protected readonly token = signal(this.#route.snapshot.fragment ?? '');
  readonly #model = signal(EMPTY);
  readonly #problem = signal<ApiProblem | undefined>(undefined);
  protected readonly done = signal(false);

  protected readonly form = form(
    this.#model,
    (path) => validateNewPassword(path.newPassword, path.repeat, this.newM),
    {
      submission: {
        action: async () => {
          this.#problem.set(undefined);
          const { newPassword } = this.#model();
          try {
            await this.#api.resetPassword(this.token(), newPassword);
          } catch (error) {
            this.form().reset({ ...EMPTY });
            this.#showProblem(asApiProblem(error));
            return;
          }
          // The link can belong to another user than the one signed in here: the server knows.
          if (this.#session.user()) await this.#auth.retry();
          if (this.#session.user()) {
            this.done.set(true);
            this.#dropLink();
            return;
          }
          await this.#router.navigateByUrl('/login?reset=1', { replaceUrl: true });
        },
      },
    },
  );

  protected readonly newError = computed(() => {
    const state = this.form.newPassword();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });
  protected readonly repeatError = computed(() => {
    const state = this.form.repeat();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });
  protected readonly errorText = computed(() => {
    if (this.done()) return undefined;
    if (this.token() === '') return this.#core().reasons.link_invalid;
    const problem = this.#problem();
    return problem ? problemMessage(problem, this.#core()) : undefined;
  });

  #showProblem(problem: ApiProblem): void {
    this.#problem.set(problem);
    if (problem.reason === 'link_invalid') this.#dropLink();
  }

  #dropLink(): void {
    this.token.set('');
    focusAfterRenderIfLost(this.#host.nativeElement, this.#injector, 'h1');
    void this.#router.navigate([], { relativeTo: this.#route, replaceUrl: true });
  }
}
