import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MAX_NAME } from '../../core/category-name/category-text';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { CATEGORIES_MESSAGES } from './settings.messages';

interface NameUkDraft {
  nameUk: string;
}

/** Changes the Ukrainian name of one category or label; its page saves it. */
@Component({
  selector: 'app-name-uk-form',
  imports: [FormField, MatButtonModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './name-uk-form.html',
  styleUrl: './name-uk-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NameUkForm {
  readonly name = input.required<string>();
  readonly shownAs = input.required<string>();
  readonly nameUk = input.required<string | null>();
  readonly busy = input(false);
  readonly error = input('');
  /** The typed name; null takes the Ukrainian name away. */
  readonly saved = output<string | null>();
  readonly cancelled = output();
  /** The typed text changed, so an error about the last one is old. */
  readonly edited = output();

  protected readonly m = inject(I18n).text(CATEGORIES_MESSAGES);
  // Another read of the same name must not replace what the user is typing.
  readonly #model = linkedSignal<{ name: string; nameUk: string }, NameUkDraft>({
    source: () => ({ name: this.name(), nameUk: this.nameUk() ?? '' }),
    computation: ({ name, nameUk }, previous) => {
      const typed =
        previous?.source.name === name && previous.value.nameUk !== previous.source.nameUk;
      return typed ? previous.value : { nameUk };
    },
  });
  protected readonly form = form(this.#model, (path) => {
    validate(path.nameUk, ({ value }) =>
      value().trim().length > MAX_NAME
        ? { kind: 'long', message: this.m().nameTooLong(MAX_NAME) }
        : undefined,
    );
  });
  protected readonly fieldError = computed(() => {
    const state = this.form.nameUk();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.busy()) return;
    void submit(this.form, {
      action: () => {
        this.saved.emit(this.#model().nameUk.trim() || null);
        return Promise.resolve(undefined);
      },
    });
  }
}
