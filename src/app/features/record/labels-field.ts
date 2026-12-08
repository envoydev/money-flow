import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  inject,
  input,
  model,
  signal,
} from '@angular/core';
import { FormField, form } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';

const MAX_LABEL = 60;
const MAX_LABELS = 20;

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

  readonly #injector = inject(Injector);
  readonly #typed = signal({ text: '' });
  protected readonly typed = form(this.#typed);
  protected readonly error = signal('');

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    this.add();
  }

  protected add(): void {
    const label = this.#typed().text.trim();
    if (label === '') return;
    if (label.length > MAX_LABEL) {
      this.error.set(`Keep a label to ${MAX_LABEL} characters.`);
      return;
    }
    if (this.labels().includes(label)) {
      this.error.set(`${label} is already a label of this record.`);
      return;
    }
    if (this.labels().length >= MAX_LABELS) {
      this.error.set(`A record takes at most ${MAX_LABELS} labels.`);
      return;
    }
    this.error.set('');
    this.labels.set([...this.labels(), label]);
    // The box clears after the typed text renders, so the field sees the change back to empty.
    afterNextRender(() => this.#typed.set({ text: '' }), { injector: this.#injector });
  }

  protected remove(label: string): void {
    this.labels.set(this.labels().filter((name) => name !== label));
  }
}
