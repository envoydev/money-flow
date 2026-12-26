import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { I18n } from '../../core/i18n/i18n';
import { ADD_MESSAGES } from './add.messages';

/** 'Close without saving?' under a typed form. It takes the focus, and Keep editing gives it back. */
@Component({
  selector: 'app-discard-ask',
  imports: [MatButtonModule],
  template: `
    <div class="confirm" role="group" aria-labelledby="add-discard-text">
      <p id="add-discard-text">{{ m().discardAsk }}</p>
      <div class="buttons">
        <button #keepButton matButton="filled" type="button" (click)="keepEditing()">
          {{ m().keepEditing }}
        </button>
        <button matButton type="button" (click)="discard.emit()">{{ m().discard }}</button>
      </div>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }

    .confirm {
      display: grid;
      gap: var(--space-3);
      margin-block-start: var(--space-4);
      padding: var(--space-4);
      border: 1px solid var(--color-line);
      border-radius: var(--radius);

      p {
        margin: 0;
      }
    }

    .buttons {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiscardAsk {
  /** The element of the form the question is about. */
  readonly form = input.required<HTMLElement>();
  readonly keep = output();
  readonly discard = output();

  protected readonly m = inject(I18n).text(ADD_MESSAGES);
  readonly #document = inject(DOCUMENT);
  #focusedBefore = this.#document.activeElement;
  private readonly keepButton = viewChild.required('keepButton', {
    read: ElementRef<HTMLButtonElement>,
  });

  constructor() {
    afterNextRender(() => this.keepButton().nativeElement.focus());
  }

  /** For a close asked for again while the question is open. */
  askAgain(): void {
    const active = this.#document.activeElement;
    // The X of the form is not a field to go back to.
    if (active?.matches('input, select, textarea') && this.form().contains(active)) {
      this.#focusedBefore = active;
    }
    this.keepButton().nativeElement.focus();
  }

  protected keepEditing(): void {
    const form = this.form();
    const before = this.#focusedBefore;
    // A field of the tab that was left cannot take the focus.
    const shown = (field: Element): boolean => field.closest('[hidden]') === null;
    const target =
      before instanceof HTMLElement && form.contains(before) && shown(before)
        ? before
        : Array.from(form.querySelectorAll<HTMLElement>('input, select, textarea')).find(shown);
    target?.focus();
    this.keep.emit();
  }
}
