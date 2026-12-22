import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormField, FormRoot, form, maxLength, required } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, Router } from '@angular/router';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { ApiProblem, asApiProblem, problemText } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { LanguageSwitch } from '../../core/i18n/language-switch';
import { Icon } from '../../core/icon/icon';
import { brandIcon } from '../../core/icon/icons';
import { ThemeToggle } from '../../core/theme/theme-toggle';
import { LOGIN_MESSAGES } from './login.messages';

interface LoginModel {
  username: string;
  password: string;
}

const MAX_USERNAME_LENGTH = 64;
const MAX_PASSWORD_LENGTH = 256;

const HOME_URL = '/';
const LOGIN_PATH = '/login';

// Only a path inside this app: '//host' and '/\\host' are read by browsers as another site.
function safeReturnUrl(value: string | null): string {
  if (value === null || !value.startsWith('/')) return HOME_URL;
  if (value.startsWith('//') || value.startsWith('/\\')) return HOME_URL;
  const path = value.split(/[?#]/, 1)[0];
  return path === LOGIN_PATH ? HOME_URL : value;
}

@Component({
  selector: 'app-login-page',
  imports: [
    FormField,
    FormRoot,
    Icon,
    LanguageSwitch,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    ThemeToggle,
  ],
  providers: [provideFormFieldDefaults()],
  templateUrl: './login-page.html',
  styleUrl: './login-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  readonly #auth = inject(AuthService);
  readonly #router = inject(Router);
  readonly #query = inject(ActivatedRoute).snapshot.queryParamMap;
  readonly #returnUrl = safeReturnUrl(this.#query.get('returnUrl'));

  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(LOGIN_MESSAGES);

  protected readonly brandIcon = brandIcon;
  protected readonly sessionExpired = this.#query.get('expired') === '1';

  readonly #model = signal<LoginModel>({ username: '', password: '' });
  readonly #problem = signal<ApiProblem | undefined>(undefined);
  readonly #invalidSubmit = signal(false);

  protected readonly form = form(
    this.#model,
    (path) => {
      required(path.username);
      maxLength(path.username, MAX_USERNAME_LENGTH);
      required(path.password);
      maxLength(path.password, MAX_PASSWORD_LENGTH);
    },
    {
      submission: {
        action: async () => {
          this.#problem.set(undefined);
          this.#invalidSubmit.set(false);
          const { username, password } = this.#model();
          try {
            await this.#auth.login(username, password);
          } catch (error) {
            this.#problem.set(asApiProblem(error));
            this.#model.update((model) => ({ ...model, password: '' }));
            return;
          }
          await this.#router.navigateByUrl(this.#returnUrl);
        },
        onInvalid: () => {
          this.#problem.set(undefined);
          this.#invalidSubmit.set(true);
        },
      },
    },
  );

  protected readonly errorText = computed(() => {
    if (this.#invalidSubmit()) return this.m().enterBoth;
    const problem = this.#problem();
    return problem ? problemText(problem.code, this.#core()) : undefined;
  });
}
