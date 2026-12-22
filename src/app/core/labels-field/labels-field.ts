import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  model,
  signal,
} from '@angular/core';
import { FormField, form } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { focusAfterRender } from '../focus';
import { I18n } from '../i18n/i18n';
import { LABELS_FIELD_MESSAGES } from './labels-field.messages';

const MAX_LABEL = 60;
const MAX_LABELS = 20;

type LabelProblem =
  | { readonly kind: 'tooLong' }
  | { readonly kind: 'duplicate'; readonly label: string }
  | { readonly kind: 'tooMany' };

@Component({
  selector: 'app-labels-field',
  imports: [FormField, MatButtonModule, MatFormFieldModule, MatInputModule],
  templateUrl: './labels-field.html',
  styleUrl: './labels-field.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LabelsField {
  readonly labels = model.required<readonly string[]>();
  readonly suggestions = input<readonly string[]>([]);
  readonly fieldId = input('record-labels');

  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly #injector = inject(Injector);
  readonly #typed = signal({ text: '' });
  protected readonly typed = form(this.#typed);
  readonly #problem = signal<LabelProblem | undefined>(undefined);
  /** The text in the box that is not a label yet. */
  readonly pending = computed(() => this.#typed().text.trim());
  protected readonly m = inject(I18n).text(LABELS_FIELD_MESSAGES);
  protected readonly error = computed(() => {
    const problem = this.#problem();
    const m = this.m();
    switch (problem?.kind) {
      case undefined:
        return '';
      case 'tooLong':
        return m.tooLong(MAX_LABEL);
      case 'duplicate':
        return m.duplicate(problem.label);
      case 'tooMany':
        return m.tooMany(MAX_LABELS);
    }
  });

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    this.add();
  }

  /** Makes the typed text a label before a save; false when it cannot be one, and the box says why. */
  takePending(): boolean {
    const label = this.pending();
    if (label === '' || this.#has(label)) this.#clear();
    else this.add();
    return this.#problem() === undefined;
  }

  protected add(): void {
    const label = this.pending();
    if (label === '') return;
    if (label.length > MAX_LABEL) {
      this.#problem.set({ kind: 'tooLong' });
      return;
    }
    if (this.#has(label)) {
      this.#problem.set({ kind: 'duplicate', label });
      return;
    }
    if (this.labels().length >= MAX_LABELS) {
      this.#problem.set({ kind: 'tooMany' });
      return;
    }
    this.labels.set([...this.labels(), label]);
    this.#clear();
  }

  protected remove(label: string): void {
    this.#problem.set(undefined);
    this.labels.set(this.labels().filter((name) => name !== label));
    focusAfterRender(this.#host, this.#injector, 'input');
  }

  /** The server keeps one label per name in any case. */
  #has(label: string): boolean {
    const name = label.toLowerCase();
    return this.labels().some((other) => other.toLowerCase() === name);
  }

  #clear(): void {
    this.#problem.set(undefined);
    // The box clears after the typed text renders, so the field sees the change back to empty.
    afterNextRender(() => this.#typed.set({ text: '' }), { injector: this.#injector });
  }
}
