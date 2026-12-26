import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormField, form, submit, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { AddRequest } from '../../core/add-opener';
import { ApiProblem, asApiProblem, problemMessage } from '../../core/api/api-error';
import {
  Category,
  Currency,
  MoneyRecord,
  NewMove,
  NewRecord,
  Storage,
} from '../../core/api/api-types';
import { RecordsApi } from '../../core/api/records-api';
import { defaultCurrency, exponentOf } from '../../core/api/reference-api';
import { StoragesApi } from '../../core/api/storages-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { focusFirstInvalid } from '../../core/focus';
import { AlertSource, alertAfterChange } from '../../core/form-alert';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { amountErrorText, parseAmount } from '../../core/money';
import { categoryText } from '../../core/category-name/category-text';
import { ShownNames } from '../../core/category-name/shown-names';
import { RecordsChanged } from '../../core/records-changed';
import { ADD_MESSAGES } from './add.messages';
import { MoreOptions } from './more-options';

type MoveKind = 'accounts' | 'putIn' | 'takeOut';

interface MoveDraft {
  kind: MoveKind;
  occurredOn: string;
  fromAccount: string;
  fromCurrency: string;
  fromAmount: string;
  toAccount: string;
  toCurrency: string;
  toAmount: string;
  saving: string;
  account: string;
  currency: string;
  amount: string;
}

interface Sources {
  readonly request: AddRequest;
  readonly accounts: readonly Storage[];
  readonly currencies: readonly Currency[];
  readonly savings: readonly string[];
}

const ACCOUNT_NAME_HINT_LENGTH = 24;

/** The currency the account holds, so a move starts from money it has; the current one when it holds it or nothing. */
export function heldCurrency(accounts: readonly Storage[], id: string, current: string): string {
  const held = accounts.find((account) => String(account.id) === id)?.balances ?? [];
  const first = held[0]?.currency;
  return first === undefined || held.some((balance) => balance.currency === current)
    ? current
    : first;
}

function freshDraft(
  { request, accounts, currencies, savings }: Sources,
  occurredOn: string,
): MoveDraft {
  const base = defaultCurrency(currencies.map((c) => c.code));
  const chosen = accounts.find((account) => account.id === request.account);
  const account = chosen === undefined ? '' : String(chosen.id);
  // A saving move spends the request's account on its own field.
  const first = (request.saving === undefined ? chosen : undefined) ?? accounts[0];
  const other = accounts.find((candidate) => candidate !== first) ?? first;
  const from = first === undefined ? '' : String(first.id);
  const to = other === undefined ? '' : String(other.id);
  const fromCurrency = heldCurrency(accounts, from, base);
  return {
    kind: request.saving === undefined ? 'accounts' : request.takeOut ? 'takeOut' : 'putIn',
    occurredOn,
    fromAccount: from,
    fromCurrency,
    fromAmount: '',
    toAccount: to,
    toCurrency: heldCurrency(accounts, to, fromCurrency),
    toAmount: '',
    saving: request.saving ?? savings[0] ?? '',
    account,
    currency:
      currencies.find((c) => c.code === request.currency)?.code ??
      heldCurrency(accounts, account, base),
    amount: '',
  };
}

/**
 * The Move tab of the Add form: money between accounts (`/api/moves`, two sides), or into or
 * out of a saving (one `transfer` record, positive in and negative out).
 */
@Component({
  selector: 'app-move-tab',
  imports: [
    FormField,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MoreOptions,
    NgTemplateOutlet,
    RouterLink,
  ],
  providers: [provideFormFieldDefaults()],
  templateUrl: './move-tab.html',
  styleUrl: './move-tab.scss',
  host: { '[hidden]': '!shown()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MoveTab {
  /** False while another tab is open: the tab is hidden and keeps what was typed. */
  readonly shown = input(true);
  readonly request = input.required<AddRequest>();
  readonly accounts = input.required<readonly Storage[]>();
  readonly currencies = input.required<readonly Currency[]>();
  readonly categories = input.required<readonly Category[]>();
  /** The day a fresh draft starts on; it never replaces one already in the field. */
  readonly startDay = input.required<string>();
  readonly saved = output<MoneyRecord>();

  readonly #records = inject(RecordsApi);
  readonly #storages = inject(StoragesApi);
  readonly #recordsChanged = inject(RecordsChanged);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #nameTexts = inject(ShownNames).texts;
  protected readonly m = this.#i18n.text(ADD_MESSAGES);

  readonly #savingsListed = computed<readonly Category[]>(() => {
    const savings = this.categories().filter(({ kind }) => kind === 'savings');
    const wanted = this.request().saving;
    return wanted === undefined || savings.some(({ name }) => name === wanted)
      ? savings
      : [{ name: wanted, kind: 'savings', icon: null, nameUk: null }, ...savings];
  });
  protected readonly savings = computed(() => this.#savingsListed().map(({ name }) => name));

  readonly #sources = computed<Sources>(() => ({
    request: this.request(),
    accounts: this.accounts(),
    currencies: this.currencies(),
    savings: this.savings(),
  }));
  readonly #model = linkedSignal<Sources, MoveDraft>({
    source: this.#sources,
    // Untracked: a new day alone must not reset what the user typed.
    computation: (sources) => freshDraft(sources, untracked(this.startDay)),
  });

  protected readonly form = form(this.#model, (path) => {
    validate(path.occurredOn, ({ value }) =>
      value() ? undefined : { kind: 'date', message: this.m().chooseDate },
    );
    validate(path.fromAmount, ({ value, valueOf }) => {
      if (valueOf(path.kind) !== 'accounts') return undefined;
      const message = amountErrorText(
        value(),
        this.#exponentOf(valueOf(path.fromCurrency)),
        this.#core(),
      );
      return message === undefined ? undefined : { kind: 'amount', message };
    });
    validate(path.toAmount, ({ value, valueOf }) => {
      if (valueOf(path.kind) !== 'accounts') return undefined;
      const currency = valueOf(path.toCurrency);
      if (!value().trim()) {
        return currency === valueOf(path.fromCurrency)
          ? undefined
          : { kind: 'amount', message: this.m().enterArriving };
      }
      const message = amountErrorText(value(), this.#exponentOf(currency), this.#core());
      return message === undefined ? undefined : { kind: 'amount', message };
    });
    validate(path.toAccount, ({ value, valueOf }) =>
      valueOf(path.kind) === 'accounts' &&
      value() === valueOf(path.fromAccount) &&
      valueOf(path.toCurrency) === valueOf(path.fromCurrency)
        ? { kind: 'same', message: this.m().sameAccount }
        : undefined,
    );
    validate(path.amount, ({ value, valueOf }) => {
      if (valueOf(path.kind) === 'accounts') return undefined;
      const message = amountErrorText(
        value(),
        this.#exponentOf(valueOf(path.currency)),
        this.#core(),
      );
      return message === undefined ? undefined : { kind: 'amount', message };
    });
  });

  readonly #problem = linkedSignal<AlertSource<MoveDraft>, ApiProblem | undefined>({
    source: () => [this.#model(), undefined],
    computation: alertAfterChange,
  });

  protected readonly moreOpen = signal(false);
  protected readonly kind = computed(() => this.#model().kind);
  protected readonly fromCurrency = computed(() => this.#model().fromCurrency);
  protected readonly currency = computed(() => this.#model().currency);
  protected readonly sameCurrency = computed(
    () => this.#model().fromCurrency === this.#model().toCurrency,
  );
  protected readonly kinds = computed(() => {
    const m = this.m();
    return [
      { value: 'accounts', label: m.betweenAccounts },
      { value: 'putIn', label: m.putIn },
      { value: 'takeOut', label: m.takeOut },
    ] as const;
  });
  protected readonly savingTitles = computed(() => {
    const names = this.#nameTexts();
    const savings = this.#savingsListed();
    return savings.map(({ name }) => ({ name, title: categoryText(name, savings, names) }));
  });
  protected readonly saveLabel = computed(() => {
    const m = this.m();
    const kind = this.kind();
    return kind === 'accounts' ? m.saveMove : kind === 'putIn' ? m.savePutIn : m.saveTakeOut;
  });
  protected readonly fromAccountName = computed(() => this.#longName(this.#model().fromAccount));
  protected readonly toAccountName = computed(() => this.#longName(this.#model().toAccount));

  /** True once an amount is typed, so leaving would lose it. */
  readonly dirty = computed(() => {
    const model = this.#model();
    return [model.fromAmount, model.toAmount, model.amount].some((text) => text.trim() !== '');
  });

  readonly submitting = computed(() => this.form().submitting());

  readonly #tried = signal(false);
  protected readonly dateError = this.#firstError(() => this.form.occurredOn());
  protected readonly fromAmountError = this.#firstError(() => this.form.fromAmount());
  protected readonly toAmountError = this.#firstError(() => this.form.toAmount());
  protected readonly toAccountError = this.#firstError(() => this.form.toAccount());
  protected readonly amountError = this.#firstError(() => this.form.amount());

  protected readonly formError = computed(() => {
    const problem = this.#problem();
    if (!problem) return undefined;
    return problem.code === 'network' ? this.m().moveLost : problemMessage(problem, this.#core());
  });

  private readonly firstAmount = viewChild<ElementRef<HTMLInputElement>>('firstAmount');
  readonly #fromAccount = computed(() => this.#model().fromAccount);
  readonly #toAccount = computed(() => this.#model().toAccount);
  readonly #account = computed(() => this.#model().account);

  constructor() {
    // After the render: a tab shown again cannot take the focus while it is still hidden.
    afterRenderEffect(() => {
      if (this.shown()) this.firstAmount()?.nativeElement.focus();
    });
    effect(() => {
      const from = this.#fromAccount();
      const account = this.#account();
      untracked(() => this.#followHeldCurrency(from, account));
    });
    effect(() => {
      const to = this.#toAccount();
      untracked(() => this.#followArrivingCurrency(to));
    });
    let differed = false;
    effect(() => {
      const same = this.sameCurrency();
      // The rate no longer applies, and the field that held it is out of sight.
      if (same && differed) {
        untracked(() => this.#model.update((model) => ({ ...model, toAmount: '' })));
      }
      differed = !same;
    });
  }

  /** An empty field is an error only after Save, so passing through it shows nothing. */
  #firstError(
    field: () => {
      touched(): boolean;
      value(): string;
      errors(): readonly { message?: string }[];
    },
  ) {
    return computed(() => {
      const state = field();
      const shown = state.touched() && (this.#tried() || state.value().trim() !== '');
      return shown ? state.errors()[0]?.message : undefined;
    });
  }

  protected selectKind(kind: MoveKind): void {
    this.#model.update((model) => ({ ...model, kind }));
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (this.form().submitting()) return;
    this.#tried.set(true);
    void submit(this.form, {
      action: async () => {
        this.#problem.set(undefined);
        try {
          const record = await this.#send(this.#model());
          this.#recordsChanged.notify();
          this.saved.emit(record);
        } catch (error) {
          const problem = asApiProblem(error);
          this.#problem.set(problem);
          // The server may have saved it before the connection broke, so the pages read again.
          if (problem.code === 'network') this.#recordsChanged.notify();
        }
        return undefined;
      },
      onInvalid: () => {
        if (
          this.form.occurredOn().invalid() ||
          (this.sameCurrency() && this.form.toAmount().invalid())
        )
          this.moreOpen.set(true);
        focusFirstInvalid(this.#host.nativeElement, this.#injector);
      },
    });
  }

  async #send(model: MoveDraft): Promise<MoneyRecord> {
    if (model.kind === 'accounts') {
      const move = await this.#storages.move(this.#newMove(model));
      return move.records[0];
    }
    return this.#records.create(this.#newRecord(model));
  }

  // An account that holds other currencies cannot send the one shown; the saving's own one stays.
  #followHeldCurrency(fromAccount: string, account: string): void {
    this.#model.update((model) => {
      const fromCurrency = heldCurrency(this.accounts(), fromAccount, model.fromCurrency);
      const { saving, currency: savingCurrency } = this.request();
      const currency =
        savingCurrency !== undefined && model.saving === saving
          ? model.currency
          : heldCurrency(this.accounts(), account, model.currency);
      if (fromCurrency === model.fromCurrency && currency === model.currency) return model;
      return {
        ...model,
        fromCurrency,
        toCurrency:
          model.toCurrency === model.fromCurrency
            ? heldCurrency(this.accounts(), model.toAccount, fromCurrency)
            : model.toCurrency,
        currency,
      };
    });
  }

  #followArrivingCurrency(toAccount: string): void {
    this.#model.update((model) => {
      const toCurrency = heldCurrency(this.accounts(), toAccount, model.toCurrency);
      return toCurrency === model.toCurrency ? model : { ...model, toCurrency };
    });
  }

  #longName(accountId: string): string | undefined {
    const name = this.accounts().find((account) => String(account.id) === accountId)?.name;
    return name !== undefined && name.length > ACCOUNT_NAME_HINT_LENGTH ? name : undefined;
  }

  #exponentOf(code: string): number {
    return exponentOf(this.currencies(), code) ?? 0;
  }

  #minor(text: string, currency: string): number {
    const parsed = parseAmount(text, this.#exponentOf(currency));
    if (!parsed.ok) throw new Error('amount validated before submit');
    return parsed.minor;
  }

  #newMove(model: MoveDraft): NewMove {
    const fromMinor = this.#minor(model.fromAmount, model.fromCurrency);
    const toMinor = model.toAmount.trim()
      ? this.#minor(model.toAmount, model.toCurrency)
      : fromMinor;
    return {
      occurredOn: model.occurredOn,
      from: {
        storageId: Number(model.fromAccount),
        amountMinor: fromMinor,
        currency: model.fromCurrency,
      },
      to: { storageId: Number(model.toAccount), amountMinor: toMinor, currency: model.toCurrency },
    };
  }

  #newRecord(model: MoveDraft): NewRecord {
    const minor = this.#minor(model.amount, model.currency);
    return {
      occurredOn: model.occurredOn,
      amountMinor: model.kind === 'takeOut' ? -minor : minor,
      currency: model.currency,
      direction: 'transfer',
      category: model.saving,
      ...(model.account === '' ? {} : { storageId: Number(model.account) }),
    };
  }
}
