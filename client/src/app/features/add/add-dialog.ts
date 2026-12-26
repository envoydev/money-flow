import { Location } from '@angular/common';
import { LiveAnnouncer } from '@angular/cdk/a11y';
import { BreakpointObserver } from '@angular/cdk/layout';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { NavigationStart, Router } from '@angular/router';
import { filter, lastValueFrom, merge } from 'rxjs';
import { AddRequest } from '../../core/add-opener';
import { Session } from '../../core/auth/session';
import { I18n } from '../../core/i18n/i18n';
import { AddForm } from './add-form';
import { ADD_MESSAGES } from './add.messages';
import { DiscardAsk } from './discard-ask';

const PHONE_QUERY = '(max-width: 599.98px)';
const ADD_ENTRY = 'addForm';

function isAddEntry(state: unknown): boolean {
  return typeof state === 'object' && state !== null && ADD_ENTRY in state;
}

/** The Add form in a dialog. Escape, the backdrop, the X and the browser's Back ask first when something is typed. */
@Component({
  selector: 'app-add-dialog',
  imports: [AddForm, DiscardAsk],
  template: `
    <app-add-form
      [request]="request"
      (saved)="afterSave()"
      (left)="leave()"
      (submit)="confirming.set(false)"
    />
    @if (confirming()) {
      <app-discard-ask
        [form]="formElement().nativeElement"
        (keep)="confirming.set(false)"
        (discard)="close()"
      />
    }
  `,
  styles: `
    :host {
      display: block;
      padding: var(--space-5);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AddDialog {
  protected readonly request = inject<AddRequest>(MAT_DIALOG_DATA);
  protected readonly m = inject(I18n).text(ADD_MESSAGES);
  protected readonly confirming = signal(false);

  readonly #ref = inject<MatDialogRef<AddDialog>>(MatDialogRef);
  readonly #announcer = inject(LiveAnnouncer);
  private readonly addForm = viewChild.required(AddForm);
  private readonly discardAsk = viewChild(DiscardAsk);
  protected readonly formElement = viewChild.required(AddForm, { read: ElementRef<HTMLElement> });

  readonly #location = inject(Location);
  readonly #back = this.#location.subscribe(() => this.#onBack());
  #closed = false;

  constructor() {
    merge(
      this.#ref.keydownEvents().pipe(filter((event) => event.key === 'Escape')),
      this.#ref.backdropClick(),
    )
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.leave());
    // A link in the form leads to another page and takes the place of the form's history entry.
    inject(Router)
      .events.pipe(
        filter(
          (event) => event instanceof NavigationStart && event.navigationTrigger === 'imperative',
        ),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.#shut());
    this.#addHistoryEntry();
    inject(DestroyRef).onDestroy(() => this.#back.unsubscribe());
    const session = inject(Session);
    effect(() => {
      // The way to the login page is under way, so the history stays as it is.
      if (session.state().kind === 'signed-out') this.#shut();
    });
  }

  protected afterSave(): void {
    void this.#announcer.announce(this.m().saved, 'polite');
    this.close();
  }

  /** A running save holds the dialog: closing it would hide whether the record was saved. */
  protected leave(): void {
    if (this.addForm().busy()) return;
    if (!this.addForm().dirty()) {
      this.close();
      return;
    }
    this.discardAsk()?.askAgain();
    this.confirming.set(true);
  }

  protected close(): void {
    if (this.#closed) return;
    const ownsEntry = isAddEntry(this.#location.getState());
    this.#shut();
    if (ownsEntry) this.#location.back();
  }

  #shut(): void {
    this.#closed = true;
    this.#back.unsubscribe();
    this.#ref.close();
  }

  /** Back takes only the form's own history entry, so the page under it stays. */
  #onBack(): void {
    if (this.addForm().busy() || this.addForm().dirty()) this.#addHistoryEntry();
    this.leave();
  }

  #addHistoryEntry(): void {
    this.#location.go(this.#location.path(true), '', { [ADD_ENTRY]: true });
  }
}

/** Shows the form over the open page and settles when it is closed. Full screen on a phone. */
export async function openAddDialog(injector: Injector, request: AddRequest): Promise<void> {
  const phone = injector.get(BreakpointObserver).isMatched(PHONE_QUERY);
  const ref = injector.get(MatDialog).open(AddDialog, {
    data: request,
    ariaLabelledBy: 'add-title',
    autoFocus: 'dialog',
    disableClose: true,
    closeOnNavigation: false,
    ...(phone
      ? { width: '100vw', maxWidth: '100vw', height: '100dvh', maxHeight: '100dvh' }
      : { width: '40rem', maxWidth: 'calc(100vw - 2rem)', maxHeight: '90dvh' }),
  });
  await lastValueFrom(ref.afterClosed(), { defaultValue: undefined });
}
