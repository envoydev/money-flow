import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { ApiProblem, asApiProblem, problemText } from '../../core/api/api-error';
import { focusFirstInvalid } from '../../core/focus';
import { StoragesApi } from './storages-api';

export interface StorageRow {
  readonly id: number;
  readonly name: string;
  readonly kind: string;
  readonly archived: boolean;
  readonly balances: readonly { readonly currency: string; readonly text: string }[];
}

type Mode = 'view' | 'renaming' | 'confirming';

const MAX_NAME_LENGTH = 100;
const CONNECTION_LOST_TEXT = 'Connection lost - check the list before you try again.';
const DELETE_REFUSED_TEXT =
  'Records still use this storage. Archive it to hide it and keep its history.';

@Component({
  selector: 'app-storage-item',
  imports: [FormField, MatButtonModule, MatCardModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './storage-item.html',
  styleUrl: './storage-item.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StorageItem {
  readonly storage = input.required<StorageRow>();
  readonly changed = output<string>();
  readonly listChanged = output<string>();
  readonly listVersion = input<unknown>(undefined);
  readonly reloadRequested = output<void>();

  readonly #api = inject(StoragesApi);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly mode = signal<Mode>('view');
  protected readonly busy = signal(false);
  protected readonly status = signal('');

  readonly #model = signal({ name: '' });
  // A card has no field to edit after archive or delete, so a successful reload ends its alert.
  readonly #problem = linkedSignal<unknown, ApiProblem | undefined>({
    source: () => [this.#model(), this.listVersion()],
    computation: () => undefined,
  });
  readonly #refusedDelete = signal(false);

  protected readonly form = form(this.#model, (path) => {
    validate(path.name, ({ value }) => {
      const name = value().trim();
      if (!name) return { kind: 'name', message: 'Enter a name.' };
      return name.length > MAX_NAME_LENGTH
        ? { kind: 'name', message: `Keep the name to ${MAX_NAME_LENGTH} characters.` }
        : undefined;
    });
  });

  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');
  private readonly confirmButton = viewChild<string, ElementRef<HTMLButtonElement>>(
    'confirmButton',
    {
      read: ElementRef,
    },
  );
  private readonly renameButton = viewChild<string, ElementRef<HTMLButtonElement>>('renameButton', {
    read: ElementRef,
  });
  private readonly deleteButton = viewChild<string, ElementRef<HTMLButtonElement>>('deleteButton', {
    read: ElementRef,
  });

  protected readonly nameError = computed(() => {
    const state = this.form.name();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });

  protected readonly problemText = computed(() => {
    const problem = this.#problem();
    if (!problem) return undefined;
    if (problem.code === 'network') return CONNECTION_LOST_TEXT;
    if (problem.code !== 'conflict') return problemText(problem.code);
    return this.#refusedDelete() ? DELETE_REFUSED_TEXT : problem.message;
  });

  protected startRename(): void {
    this.status.set('');
    this.#problem.set(undefined);
    this.#model.set({ name: this.storage().name });
    this.form().reset();
    this.mode.set('renaming');
    this.#focusAfterRender(() => this.nameInput()?.nativeElement);
  }

  protected askToDelete(): void {
    this.status.set('');
    this.#problem.set(undefined);
    this.mode.set('confirming');
    this.#focusAfterRender(() => this.confirmButton()?.nativeElement);
  }

  protected cancel(): void {
    if (this.busy()) return;
    const from = this.mode();
    this.#problem.set(undefined);
    this.mode.set('view');
    this.#focusAfterRender(
      () => (from === 'renaming' ? this.renameButton() : this.deleteButton())?.nativeElement,
    );
  }

  protected onRename(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        const done = await this.#run(() => this.#api.rename(this.storage().id, this.#model().name));
        if (done) {
          this.status.set('Storage renamed.');
          this.changed.emit('Storage renamed.');
          this.#focusAfterRender(() => this.renameButton()?.nativeElement);
        }
        return undefined;
      },
      onInvalid: () => focusFirstInvalid(this.#host.nativeElement, this.#injector),
    });
  }

  protected async onArchive(): Promise<void> {
    if (this.busy()) return;
    this.status.set('');
    const archived = !this.storage().archived;
    const done = await this.#run(() => this.#api.setArchived(this.storage().id, archived));
    if (done) this.listChanged.emit(archived ? 'Storage archived.' : 'Storage restored.');
  }

  protected async onDelete(): Promise<void> {
    if (this.busy()) return;
    const done = await this.#run(() => this.#api.remove(this.storage().id));
    if (done) {
      this.listChanged.emit('Storage deleted.');
      return;
    }
    this.#refusedDelete.set(true);
    this.mode.set('view');
    this.#focusAfterRender(() => this.deleteButton()?.nativeElement);
  }

  async #run(call: () => Promise<void>): Promise<boolean> {
    this.#problem.set(undefined);
    this.#refusedDelete.set(false);
    this.busy.set(true);
    try {
      await call();
      this.mode.set('view');
      return true;
    } catch (error) {
      const problem = asApiProblem(error);
      this.#problem.set(problem);
      if (problem.code === 'network') this.reloadRequested.emit();
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  #focusAfterRender(target: () => HTMLElement | undefined): void {
    afterNextRender(() => target()?.focus(), { injector: this.#injector });
  }
}
