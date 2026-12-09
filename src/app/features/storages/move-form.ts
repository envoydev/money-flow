import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  untracked,
} from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { ApiProblem, asApiProblem, problemText } from '../../core/api/api-error';
import { CORE_MESSAGES } from '../../core/core.messages';
import { I18n } from '../../core/i18n/i18n';
import { STORAGES_MESSAGES } from './storages.messages';
import { Currency, Move, NewMove, Storage } from '../../core/api/api-types';
import { localToday } from '../../core/dates';
import { focusFirstInvalid, revealStatus } from '../../core/focus';
import { AlertSource, alertAfterChange } from '../../core/form-alert';
import { amountErrorText, parseAmount } from '../../core/money';
import { StoragesApi } from './storages-api';

interface MoveFormModel {
  occurredOn: string;
  fromStorage: string;
  fromCurrency: string;
  fromAmount: string;
  toStorage: string;
  toCurrency: string;
  toAmount: string;
}

interface Sources {
  storages: readonly Storage[];
  currencies: readonly Currency[];
}

const DEFAULT_CURRENCY = 'UAH';
const STORAGE_NAME_HINT_LENGTH = 24;

function freshModel({ storages, currencies }: Sources): MoveFormModel {
  const currency =
    (currencies.find((c) => c.code === DEFAULT_CURRENCY) ?? currencies[0])?.code ?? '';
  const from = storages[0]?.id;
  const to = storages[1]?.id ?? from;
  return {
    occurredOn: localToday(),
    fromStorage: from === undefined ? '' : String(from),
    fromCurrency: currency,
    fromAmount: '',
    toStorage: to === undefined ? '' : String(to),
    toCurrency: currency,
    toAmount: '',
  };
}

function stillValid(model: MoveFormModel, { storages }: Sources): boolean {
  const ids = new Set(storages.map((s) => String(s.id)));
  return ids.has(model.fromStorage) && ids.has(model.toStorage);
}

@Component({
  selector: 'app-move-form',
  imports: [FormField, MatButtonModule, MatFormFieldModule, MatInputModule],
  providers: [provideFormFieldDefaults()],
  templateUrl: './move-form.html',
  styleUrl: './move-form.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MoveForm {
  readonly storages = input.required<readonly Storage[]>();
  readonly currencies = input.required<readonly Currency[]>();
  readonly listVersion = input<unknown>(undefined);
  readonly moved = output<Move>();
  readonly reloadRequested = output<void>();

  readonly #api = inject(StoragesApi);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(STORAGES_MESSAGES);

  readonly #sources = computed<Sources>(() => ({
    storages: this.storages(),
    currencies: this.currencies(),
  }));

  readonly #model = linkedSignal<Sources, MoveFormModel>({
    source: this.#sources,
    computation: (sources, previous) =>
      previous && stillValid(previous.value, sources) ? previous.value : freshModel(sources),
  });

  protected readonly form = form(this.#model, (path) => {
    validate(path.occurredOn, ({ value }) =>
      value() ? undefined : { kind: 'date', message: this.m().chooseDate },
    );
    validate(path.fromAmount, ({ value, valueOf }) => {
      const message = amountErrorText(
        value(),
        this.#exponentOf(valueOf(path.fromCurrency)),
        this.#core(),
      );
      return message === undefined ? undefined : { kind: 'amount', message };
    });
    validate(path.toAmount, ({ value, valueOf }) => {
      const currency = valueOf(path.toCurrency);
      if (!value().trim()) {
        return currency === valueOf(path.fromCurrency)
          ? undefined
          : { kind: 'amount', message: this.m().enterArriving };
      }
      const message = amountErrorText(value(), this.#exponentOf(currency), this.#core());
      return message === undefined ? undefined : { kind: 'amount', message };
    });
    validate(path.toStorage, ({ value, valueOf }) =>
      value() === valueOf(path.fromStorage) &&
      valueOf(path.toCurrency) === valueOf(path.fromCurrency)
        ? { kind: 'same', message: this.m().sameStorage }
        : undefined,
    );
  });

  readonly #problem = linkedSignal<AlertSource<MoveFormModel>, ApiProblem | undefined>({
    source: () => [this.#model(), this.listVersion()],
    computation: alertAfterChange,
  });
  protected readonly status = linkedSignal({ source: this.#model, computation: () => '' });

  readonly #fromStorage = computed(() => this.#model().fromStorage);
  protected readonly fromStorageName = computed(() => this.#longName(this.#fromStorage()));
  protected readonly toStorageName = computed(() => this.#longName(this.#model().toStorage));

  constructor() {
    effect(() => {
      const storageId = this.#fromStorage();
      untracked(() => this.#followHeldCurrency(storageId));
    });
  }

  protected readonly sameCurrency = computed(
    () => this.#model().fromCurrency === this.#model().toCurrency,
  );

  protected readonly dateError = this.#firstError(() => this.form.occurredOn());
  protected readonly fromAmountError = this.#firstError(() => this.form.fromAmount());
  protected readonly toAmountError = this.#firstError(() => this.form.toAmount());
  protected readonly toStorageError = this.#firstError(() => this.form.toStorage());

  protected readonly formError = computed(() => {
    const problem = this.#problem();
    if (!problem) return undefined;
    return problem.code === 'network'
      ? this.m().lostOnMove
      : problemText(problem.code, this.#core());
  });

  #firstError(field: () => { touched(): boolean; errors(): readonly { message?: string }[] }) {
    return computed(() => {
      const state = field();
      return state.touched() ? state.errors()[0]?.message : undefined;
    });
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    void submit(this.form, {
      action: async () => {
        this.#problem.set(undefined);
        try {
          this.moved.emit(await this.#api.move(this.#newMove()));
          this.#model.update((m) => ({ ...m, fromAmount: '', toAmount: '' }));
          this.form().reset();
          this.status.set(this.m().moved);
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

  // A storage that holds money in other currencies cannot send the one shown.
  #followHeldCurrency(storageId: string): void {
    const storage = this.storages().find((s) => String(s.id) === storageId);
    const held = storage?.balances.map((balance) => balance.currency) ?? [];
    const first = held[0];
    if (first === undefined) return;
    this.#model.update((m) =>
      held.includes(m.fromCurrency)
        ? m
        : {
            ...m,
            fromCurrency: first,
            toCurrency: m.toCurrency === m.fromCurrency ? first : m.toCurrency,
          },
    );
  }

  #longName(storageId: string): string | undefined {
    const name = this.storages().find((s) => String(s.id) === storageId)?.name;
    return name !== undefined && name.length > STORAGE_NAME_HINT_LENGTH ? name : undefined;
  }

  #exponentOf(code: string): number {
    return this.currencies().find((c) => c.code === code)?.exponent ?? 0;
  }

  #minor(text: string, currency: string): number {
    const parsed = parseAmount(text, this.#exponentOf(currency));
    if (!parsed.ok) throw new Error('amount validated before submit');
    return parsed.minor;
  }

  #newMove(): NewMove {
    const m = this.#model();
    const fromMinor = this.#minor(m.fromAmount, m.fromCurrency);
    const toMinor = m.toAmount.trim() ? this.#minor(m.toAmount, m.toCurrency) : fromMinor;
    return {
      occurredOn: m.occurredOn,
      from: { storageId: Number(m.fromStorage), amountMinor: fromMinor, currency: m.fromCurrency },
      to: { storageId: Number(m.toStorage), amountMinor: toMinor, currency: m.toCurrency },
    };
  }
}
