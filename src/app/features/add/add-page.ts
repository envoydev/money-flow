import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { AddRequest } from '../../core/add-opener';
import { AddForm } from './add-form';

const CELLS_URL = '/settings/cells';

function positiveId(raw: string | null | undefined): number | undefined {
  return raw !== null && raw !== undefined && /^[1-9]\d{0,15}$/.test(raw) ? Number(raw) : undefined;
}

/** The `/add` address: the same form as the dialog, filled from the query (`tab`, `category`, `account`, `cell`, `period`). */
@Component({
  selector: 'app-add-page',
  imports: [AddForm],
  template: `<app-add-form class="card" [request]="request()" (saved)="done()" (left)="leave()" />`,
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
    void this.#router.navigateByUrl('/');
  }
}
