import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { AccountApi } from '../../core/api/account-api';
import { type ApiProblem, asApiProblem, problemMessage } from '../../core/api/api-error';
import type { SavedEmail } from '../../core/api/api-types';
import { Session } from '../../core/auth/session';
import { CORE_MESSAGES } from '../../core/core.messages';
import { focusAfterRenderIfLost } from '../../core/focus';
import { type AlertSource, alertAfterChange } from '../../core/form-alert';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { EMAIL_MESSAGES } from './account.messages';

interface EmailDraft {
  email: string;
  currentPassword: string;
}

type Outcome = SavedEmail['link'] | 'removed';

/** The user's email: read, saved, changed and removed in one card of the Settings page. */
@Component({
  selector: 'app-email-card',
  imports: [FormField, LoadFailed, MatButtonModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './email-card.html',
  styleUrl: './account-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmailCard {
  readonly #api = inject(AccountApi);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #emails = resource({ loader: () => this.#api.email() });

  protected readonly m = this.#i18n.text(EMAIL_MESSAGES);
  protected readonly user = inject(Session).user;
  protected readonly loadFailed = computed(() => this.#emails.error() !== undefined);
  protected readonly emails = computed(() =>
    this.#emails.hasValue() ? this.#emails.value() : undefined,
  );
  protected readonly hasEmail = computed(() => {
    const emails = this.emails();
    return emails !== undefined && (emails.email !== null || emails.waitingEmail !== null);
  });
  protected readonly missingKeys = computed(() => this.emails()?.mail.missingKeys.join(', ') ?? '');

  readonly #model = signal<EmailDraft>({ email: '', currentPassword: '' });
  protected readonly form = form(this.#model, (path) => {
    validate(path.email, ({ value }) =>
      value().trim() === '' ? { kind: 'blank', message: this.m().emailBlank } : undefined,
    );
    validate(path.currentPassword, ({ value }) =>
      value() === '' ? { kind: 'blank', message: this.m().currentPasswordBlank } : undefined,
    );
  });
  protected readonly emailError = computed(() => {
    const state = this.form.email();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });
  protected readonly passwordError = computed(() => {
    const state = this.form.currentPassword();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });

  readonly #outcome = signal<Outcome | undefined>(undefined);
  readonly #removing = signal(false);
  protected readonly busy = computed(() => this.#removing() || this.form().submitting());
  protected readonly status = computed(() => {
    const m = this.m();
    switch (this.#outcome()) {
      case 'sent':
        return m.linkSent;
      case 'not_needed':
        return m.alreadyConfirmed;
      case 'removed':
        return m.removed;
      default:
        return '';
    }
  });

  readonly #problem = linkedSignal<AlertSource<EmailDraft>, ApiProblem | undefined>({
    source: () => [this.#model(), undefined],
    computation: alertAfterChange,
  });
  protected readonly error = computed(() => {
    const problem = this.#problem();
    if (problem !== undefined) return problemMessage(problem, this.#core());
    return this.#outcome() === 'failed' ? this.m().linkFailed : '';
  });

  protected retry(): void {
    this.#emails.reload();
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.busy()) return;
    void submit(this.form, {
      action: async () => {
        this.#forgetOutcome();
        const { email, currentPassword } = this.#model();
        try {
          const { link, ...emails } = await this.#api.saveEmail(
            email.trim(),
            currentPassword,
            this.#i18n.lang(),
          );
          this.#emails.set(emails);
          this.#outcome.set(link);
          this.form().reset({ email: '', currentPassword: '' });
        } catch (error) {
          this.form().reset({ email, currentPassword: '' });
          this.#problem.set(asApiProblem(error));
        }
        return undefined;
      },
    });
  }

  protected async remove(): Promise<void> {
    if (this.busy()) return;
    this.#removing.set(true);
    this.#forgetOutcome();
    try {
      await this.#api.removeEmail();
      this.#emails.update((emails) => emails && { ...emails, email: null, waitingEmail: null });
      this.#outcome.set('removed');
      focusAfterRenderIfLost(this.#host.nativeElement, this.#injector, '#account-email', 'h2');
    } catch (error) {
      this.#problem.set(asApiProblem(error));
    } finally {
      this.#removing.set(false);
    }
  }

  #forgetOutcome(): void {
    this.#problem.set(undefined);
    this.#outcome.set(undefined);
  }
}
