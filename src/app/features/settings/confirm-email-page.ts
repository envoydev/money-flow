import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AccountApi } from '../../core/api/account-api';
import { type ApiProblem, asApiProblem, problemMessage } from '../../core/api/api-error';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { LoadFailed } from '../../core/load-failed/load-failed';
import { PageHeader } from '../../core/page-header/page-header';
import { CONFIRM_EMAIL_MESSAGES } from './account.messages';

/** Where the link of the confirmation mail leads; it sends the token as soon as it opens. */
@Component({
  selector: 'app-confirm-email-page',
  imports: [LoadFailed, PageHeader],
  templateUrl: './confirm-email-page.html',
  styleUrl: './account-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmEmailPage {
  readonly #api = inject(AccountApi);
  readonly #router = inject(Router);
  readonly #route = inject(ActivatedRoute);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(CONFIRM_EMAIL_MESSAGES);

  readonly #token = this.#route.snapshot.fragment ?? '';
  readonly #state = signal<'sending' | 'confirmed' | 'invalid' | ApiProblem>(
    this.#token === '' ? 'invalid' : 'sending',
  );
  protected readonly status = computed(() => {
    const state = this.#state();
    if (state === 'sending') return this.m().sending;
    return state === 'confirmed' ? this.m().confirmed : '';
  });
  protected readonly invalid = computed(() => this.#state() === 'invalid');
  protected readonly problemText = computed(() => {
    const state = this.#state();
    return typeof state === 'object' ? problemMessage(state, this.#core()) : undefined;
  });

  constructor() {
    if (this.#token !== '') void this.send();
  }

  protected async send(): Promise<void> {
    this.#state.set('sending');
    try {
      await this.#api.confirmEmail(this.#token);
      this.#finish('confirmed');
    } catch (error) {
      const problem = asApiProblem(error);
      if (problem.reason === 'link_invalid') this.#finish('invalid');
      else this.#state.set(problem);
    }
  }

  #finish(state: 'confirmed' | 'invalid'): void {
    this.#state.set(state);
    void this.#router.navigate([], { relativeTo: this.#route, replaceUrl: true });
  }
}
