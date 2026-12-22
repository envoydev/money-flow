import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { AddRequest } from '../../core/add-opener';
import { AddForm } from './add-form';
import { DiscardAsk } from './discard-ask';

const CELLS_URL = '/settings/cells';

function positiveId(raw: string | null | undefined): number | undefined {
  return raw !== null && raw !== undefined && /^[1-9]\d{0,15}$/.test(raw) ? Number(raw) : undefined;
}

/** The `/add` address: the same form as the dialog, filled from the query (`tab`, `category`, `account`, `cell`, `period`). */
@Component({
  selector: 'app-add-page',
  imports: [AddForm, DiscardAsk],
  template: `
    <app-add-form
      class="card"
      [request]="request()"
      (saved)="done()"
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
      max-inline-size: 40rem;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AddPage {
  readonly #router = inject(Router);
  readonly #query = toSignal(inject(ActivatedRoute).queryParamMap);
  private readonly addForm = viewChild.required(AddForm);
  private readonly discardAsk = viewChild(DiscardAsk);
  protected readonly formElement = viewChild.required(AddForm, { read: ElementRef<HTMLElement> });
  protected readonly confirming = signal(false);

  protected readonly request = computed<AddRequest>(() => {
    const query = this.#query();
    const tab = query?.get('tab');
    const category = query?.get('category') ?? query?.get('block');
    const account = positiveId(query?.get('account'));
    const cellId = positiveId(query?.get('cell'));
    const period = query?.get('period');
    return {
      tab: tab === 'income' ? 'income' : 'spend',
      ...(category ? { category } : {}),
      ...(account === undefined ? {} : { account }),
      ...(cellId === undefined ? {} : { cellId }),
      ...(period ? { period } : {}),
    };
  });

  protected done(): void {
    void this.#router.navigateByUrl(this.request().cellId === undefined ? '/' : CELLS_URL);
  }

  protected leave(): void {
    if (!this.addForm().dirty()) {
      this.close();
      return;
    }
    this.discardAsk()?.askAgain();
    this.confirming.set(true);
  }

  protected close(): void {
    void this.#router.navigateByUrl('/');
  }
}
