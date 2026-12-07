import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormField, FormRoot, form, maxLength, required } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Router } from '@angular/router';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { ApiProblem, asApiProblem, problemText } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth';

interface LoginModel {
  username: string;
  password: string;
}

const MAX_USERNAME_LENGTH = 64;
const MAX_PASSWORD_LENGTH = 256;

const INVALID_SUBMIT_TEXT = 'Enter your username and password.';

@Component({
  selector: 'app-login-page',
  imports: [FormField, FormRoot, MatButtonModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './login-page.html',
  styleUrl: './login-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  readonly #auth = inject(AuthService);
  readonly #router = inject(Router);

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
            this.#model.update((m) => ({ ...m, password: '' }));
            return;
          }
          await this.#router.navigateByUrl('/');
        },
        onInvalid: () => {
          this.#problem.set(undefined);
          this.#invalidSubmit.set(true);
        },
      },
    },
  );

  protected readonly errorText = computed(() => {
    if (this.#invalidSubmit()) return INVALID_SUBMIT_TEXT;
    const problem = this.#problem();
    return problem ? problemText(problem.code) : undefined;
  });
}
