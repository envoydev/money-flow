import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { FormField, applyEach, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { ApiProblem, asApiProblem, problemMessage, problemText } from '../../core/api/api-error';
import {
  Currency,
  NewStorage,
  STORAGE_KINDS,
  Storage,
  StorageKind,
} from '../../core/api/api-types';
import { focusFirstInvalid, revealStatus } from '../../core/focus';
import { AlertSource, alertAfterChange } from '../../core/form-alert';
import { amountErrorText, parseAmount } from '../../core/money';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { STORAGES_MESSAGES } from './storages.messages';
import { StoragesApi } from './storages-api';

interface OpeningLine {
  currency: string;
  amount: string;
  debt: boolean;
}

interface StorageFormModel {
  name: string;
  kind: StorageKind;
  openings: OpeningLine[];
}

const MAX_NAME_LENGTH = 100;
const MAX_OPENINGS = 10;
const DEFAULT_CURRENCY = 'UAH';

function emptyModel(): StorageFormModel {
  return { name: '', kind: 'bank_account', openings: [] };
}

@Component({
  selector: 'app-storage-form',
  imports: [FormField, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './storage-form.html',
  styleUrl: './storage-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StorageForm {
  readonly currencies = input.required<readonly Currency[]>();
  readonly usedCurrencies = input<readonly string[]>([]);
  readonly listVersion = input<unknown>(undefined);
  readonly created = output<Storage>();
  readonly reloadRequested = output<void>();

  readonly #api = inject(StoragesApi);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);

  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(STORAGES_MESSAGES);

  protected readonly kinds = computed(() =>
    STORAGE_KINDS.map((value) => ({ value, label: this.m().kinds[value] })),
  );
  protected readonly maxOpenings = MAX_OPENINGS;

  readonly #model = signal<StorageFormModel>(emptyModel());

  protected readonly form = form(this.#model, (path) => {
    validate(path.name, ({ value }) => {
      const name = value().trim();
      if (!name) return { kind: 'name', message: this.m().enterName };
      return name.length > MAX_NAME_LENGTH
        ? { kind: 'name', message: this.m().nameTooLong(MAX_NAME_LENGTH) }
        : undefined;
    });
    applyEach(path.openings, (line) => {
      validate(line.currency, ({ value }) =>
        this.#model().openings.filter((o) => o.currency === value()).length > 1
          ? { kind: 'currency', message: this.m().currencyTwice }
          : undefined,
      );
      validate(line.amount, ({ value, valueOf }) => {
        const message = amountErrorText(
          value(),
          this.#exponentOf(valueOf(line.currency)),
          this.#core(),
        );
        return message === undefined ? undefined : { kind: 'amount', message };
      });
    });
  });

  readonly #problem = linkedSignal<AlertSource<StorageFormModel>, ApiProblem | undefined>({
    source: () => [this.#model(), this.listVersion()],
    computation: alertAfterChange,
  });
  protected readonly status = linkedSignal({ source: this.#model, computation: () => '' });

  protected readonly canAddOpening = computed(() => this.#model().openings.length < MAX_OPENINGS);

  protected readonly nameError = computed(() => {
    const state = this.form.name();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });

  protected readonly formError = computed(() => {
    const problem = this.#problem();
    if (!problem) return undefined;
    if (problem.code === 'network') return this.m().lostOnAdd;
    return problem.code === 'conflict'
      ? problemMessage(problem, this.#core())
      : problemText(problem.code, this.#core());
  });

  protected addOpening(): void {
    if (!this.canAddOpening()) return;
    const used = new Set(this.#model().openings.map((o) => o.currency));
    const codes = this.currencies().map((c) => c.code);
    const currency =
      [...this.usedCurrencies(), DEFAULT_CURRENCY, ...codes].find(
        (code) => codes.includes(code) && !used.has(code),
      ) ??
      codes[0] ??
      '';
    this.#model.update((m) => ({
      ...m,
      openings: [...m.openings, { currency, amount: '', debt: false }],
    }));
  }

  protected removeOpening(index: number): void {
    this.#model.update((m) => ({ ...m, openings: m.openings.filter((_, i) => i !== index) }));
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        this.#problem.set(undefined);
        try {
          this.created.emit(await this.#api.create(this.#newStorage()));
          this.#model.set(emptyModel());
          this.form().reset();
          this.status.set(this.m().added);
          revealStatus(this.#host.nativeElement, this.#injector);
        } catch (error) {
          const problem = asApiProblem(error);
          this.#problem.set(problem);
          if (problem.code === 'network') this.reloadRequested.emit();
        }
        return undefined;
      },
      onInvalid: () => focusFirstInvalid(this.#host.nativeElement, this.#injector),
    });
  }

  #exponentOf(code: string): number {
    return this.currencies().find((c) => c.code === code)?.exponent ?? 0;
  }

  #newStorage(): NewStorage {
    const { name, kind, openings } = this.#model();
    return {
      name: name.trim(),
      kind,
      openings: openings.map(({ currency, amount, debt }) => {
        const parsed = parseAmount(amount, this.#exponentOf(currency));
        if (!parsed.ok) throw new Error('opening validated before submit');
        return { currency, amountMinor: debt ? -parsed.minor : parsed.minor };
      }),
    };
  }
}
