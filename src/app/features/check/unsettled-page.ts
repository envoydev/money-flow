import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { FormField, form } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { asApiProblem } from '../../core/api/api-error';
import type {
  CellStatus,
  UnsettledCell,
  UnsettledPage as CellPage,
} from '../../core/api/api-types';
import { WorkbookApi } from '../../core/api/workbook-api';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';

const STATUS_NAMES: Readonly<Record<CellStatus, string>> = {
  open: 'To settle',
  recorded: 'Recorded',
  dismissed: 'Not money',
};

interface Listed {
  readonly items: readonly UnsettledCell[];
  readonly cursor: string | null;
  readonly error: string;
}

/** The last cell marked as not money, kept so the mark can be undone. */
interface Dismissed {
  readonly cell: UnsettledCell;
  readonly index: number;
}

@Component({
  selector: 'app-unsettled-page',
  imports: [FormField, MatButtonModule, MatFormFieldModule, MatInputModule, RouterLink],
  providers: [provideFormFieldDefaults()],
  templateUrl: './unsettled-page.html',
  styleUrl: './unsettled-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UnsettledPage {
  readonly #api = inject(WorkbookApi);

  protected readonly statuses = (Object.keys(STATUS_NAMES) as CellStatus[]).map((value) => ({
    value,
    name: STATUS_NAMES[value],
  }));
  readonly #filter = signal<{ status: CellStatus }>({ status: 'open' });
  protected readonly filter = form(this.#filter);

  readonly #first = resource({
    params: () => this.#filter().status,
    loader: ({ params }) => this.#api.unsettled(params),
  });
  readonly #listed = linkedSignal<CellPage | undefined, Listed>({
    source: () => (this.#first.hasValue() ? this.#first.value() : undefined),
    computation: (page) => ({
      items: page?.items ?? [],
      cursor: page?.nextCursor ?? null,
      error: '',
    }),
  });

  protected readonly cells = computed(() => this.#listed().items);
  protected readonly hasMore = computed(() => this.#listed().cursor !== null);
  protected readonly listError = computed(() => this.#listed().error);
  protected readonly loaded = computed(() => this.#first.hasValue());
  protected readonly failed = computed(() => this.#first.error() !== undefined);
  protected readonly loadingMore = signal(false);
  protected readonly busyId = signal<number | null>(null);
  protected readonly dismissed = linkedSignal<CellStatus, Dismissed | undefined>({
    source: () => this.#filter().status,
    computation: () => undefined,
  });

  async showMore(): Promise<void> {
    const cursor = this.#listed().cursor;
    const status = this.#filter().status;
    if (cursor === null || this.loadingMore()) return;
    this.loadingMore.set(true);
    try {
      const page = await this.#api.unsettled(status, cursor);
      if (this.#filter().status !== status) return;
      this.#listed.update((listed) => ({
        items: [...listed.items, ...page.items],
        cursor: page.nextCursor,
        error: '',
      }));
    } catch (error) {
      this.#listed.update((listed) => ({ ...listed, error: asApiProblem(error).message }));
    } finally {
      this.loadingMore.set(false);
    }
  }

  /** Marks a cell as not money (or money again) and takes it off the list it no longer fits. */
  async setDismissed(cell: UnsettledCell, dismissed: boolean): Promise<void> {
    if (this.busyId() !== null) return;
    this.busyId.set(cell.id);
    try {
      await this.#api.dismiss(cell.id, dismissed);
      const index = this.#listed().items.findIndex((item) => item.id === cell.id);
      this.#listed.update((listed) => ({
        ...listed,
        items: listed.items.filter((item) => item.id !== cell.id),
        error: '',
      }));
      this.dismissed.set({ cell, index: Math.max(index, 0) });
    } catch (error) {
      this.#listed.update((listed) => ({ ...listed, error: asApiProblem(error).message }));
    } finally {
      this.busyId.set(null);
    }
  }

  /** Puts the last changed cell back where it was. */
  async undo(): Promise<void> {
    const last = this.dismissed();
    if (last === undefined || this.busyId() !== null) return;
    this.busyId.set(last.cell.id);
    try {
      await this.#api.dismiss(last.cell.id, this.#filter().status !== 'open');
      this.#listed.update((listed) => ({
        ...listed,
        items: [...listed.items.slice(0, last.index), last.cell, ...listed.items.slice(last.index)],
        error: '',
      }));
      this.dismissed.set(undefined);
    } catch (error) {
      this.#listed.update((listed) => ({ ...listed, error: asApiProblem(error).message }));
    } finally {
      this.busyId.set(null);
    }
  }
}
