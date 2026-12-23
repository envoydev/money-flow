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
import { FormField, form } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { AddOpener } from '../../core/add-opener';
import { type ApiProblem, asApiProblem, problemMessage } from '../../core/api/api-error';
import type {
  CellStatus,
  UnsettledCell,
  UnsettledPage as CellPage,
} from '../../core/api/api-types';
import { WorkbookApi } from '../../core/api/workbook-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { focusAfterRenderIfLost } from '../../core/focus';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { PageHeader } from '../../core/page-header/page-header';
import { injectReloadOnChange } from '../../core/records-changed';
import { CELLS_MESSAGES } from './settings.messages';

const STATUSES: readonly CellStatus[] = ['open', 'recorded', 'dismissed'];

interface Listed {
  readonly items: readonly UnsettledCell[];
  readonly cursor: string | null;
  readonly problem: ApiProblem | undefined;
}

/** The last cell marked as not money, kept so the mark can be undone. */
interface Dismissed {
  readonly cell: UnsettledCell;
  readonly index: number;
}

@Component({
  selector: 'app-cells-page',
  imports: [FormField, MatButtonModule, MatFormFieldModule, MatInputModule, PageHeader, RouterLink],
  providers: [provideFormFieldDefaults()],
  templateUrl: './cells-page.html',
  styleUrl: './cells-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CellsPage {
  readonly #api = inject(WorkbookApi);
  readonly #opener = inject(AddOpener);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(CELLS_MESSAGES);

  protected readonly statuses = computed(() =>
    STATUSES.map((value) => ({ value, name: this.m().statuses[value] })),
  );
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
      problem: undefined,
    }),
  });

  protected readonly cells = computed(() => this.#listed().items);
  protected readonly hasMore = computed(() => this.#listed().cursor !== null);
  protected readonly listError = computed(() => {
    const problem = this.#listed().problem;
    return problem === undefined ? '' : problemMessage(problem, this.#core());
  });
  protected readonly loaded = computed(() => this.#first.hasValue());
  protected readonly failed = computed(() => this.#first.error() !== undefined);
  /** A list read now would bring back a cell marked while it runs, so no cell is marked then. */
  protected readonly reading = this.#first.isLoading;
  protected readonly loadingMore = signal(false);
  protected readonly busyId = signal<number | null>(null);
  protected readonly dismissed = linkedSignal<CellStatus, Dismissed | undefined>({
    source: () => this.#filter().status,
    computation: () => undefined,
  });

  constructor() {
    injectReloadOnChange(this.#first);
  }

  protected addRecord(cell: UnsettledCell): void {
    if (this.busyId() !== null) return;
    this.#opener.open({
      tab: 'spend',
      cellId: cell.id,
      ...(cell.periodStart === null ? {} : { period: cell.periodStart }),
    });
  }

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
        problem: undefined,
      }));
      this.#keepFocus(
        ...page.items.map((cell) => `tr.cell[data-cell="${cell.id}"] :is(a, button)`),
        '#cells-status',
      );
    } catch (error) {
      this.#report(status, error);
    } finally {
      this.loadingMore.set(false);
    }
  }

  /** Marks a cell as not money (or money again) and takes it off the list it no longer fits. */
  async setDismissed(cell: UnsettledCell, dismissed: boolean): Promise<void> {
    if (this.busyId() !== null || this.reading()) return;
    const status = this.#filter().status;
    this.busyId.set(cell.id);
    try {
      await this.#api.dismiss(cell.id, dismissed);
      if (this.#filter().status !== status) return;
      const index = this.#listed().items.findIndex((item) => item.id === cell.id);
      this.#listed.update((listed) => ({
        ...listed,
        items: listed.items.filter((item) => item.id !== cell.id),
        problem: undefined,
      }));
      this.dismissed.set({ cell, index: Math.max(index, 0) });
      this.#keepFocus('.undo-line button', 'tr.cell button');
      if (this.cells().length === 0) void this.showMore();
    } catch (error) {
      this.#report(status, error);
    } finally {
      this.busyId.set(null);
    }
  }

  /** Puts the last changed cell back where it was. */
  async undo(): Promise<void> {
    const last = this.dismissed();
    if (last === undefined || this.busyId() !== null || this.reading()) return;
    const status = this.#filter().status;
    this.busyId.set(last.cell.id);
    try {
      await this.#api.dismiss(last.cell.id, status !== 'open');
      if (this.#filter().status !== status) return;
      this.#listed.update((listed) => ({
        ...listed,
        items: [...listed.items.slice(0, last.index), last.cell, ...listed.items.slice(last.index)],
        problem: undefined,
      }));
      this.dismissed.set(undefined);
      this.#keepFocus(`tr.cell[data-cell="${last.cell.id}"] button`);
    } catch (error) {
      this.#report(status, error);
    } finally {
      this.busyId.set(null);
    }
  }

  /** A failure of a list that left the screen says nothing about the one on it. */
  #report(status: CellStatus, error: unknown): void {
    if (this.#filter().status !== status) return;
    this.#listed.update((listed) => ({ ...listed, problem: asApiProblem(error) }));
  }

  #keepFocus(...selectors: readonly string[]): void {
    focusAfterRenderIfLost(this.#host.nativeElement, this.#injector, ...selectors);
  }
}
