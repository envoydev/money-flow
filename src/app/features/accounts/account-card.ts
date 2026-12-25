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
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { ApiProblem, asApiProblem, problemMessage, problemText } from '../../core/api/api-error';
import type { Currency } from '../../core/api/api-types';
import { defaultCurrency, exponentOf } from '../../core/api/reference-api';
import { StoragesApi } from '../../core/api/storages-api';
import { CORE_MESSAGES } from '../../core/core.messages';
import { focusFirstInvalid } from '../../core/focus';
import { AlertSource, alertAfterChange } from '../../core/form-alert';
import { provideFormFieldDefaults } from '../../core/form-field-defaults';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { NAV_ICONS, moreIcon } from '../../core/icon/icons';
import { LocalDay } from '../../core/local-day';
import { amountErrorText, parseAmount } from '../../core/money';
import { ACCOUNTS_MESSAGES } from './accounts.messages';

export interface AccountRow {
  readonly id: number;
  readonly name: string;
  readonly kind: string;
  readonly archived: boolean;
  readonly balances: readonly {
    readonly currency: string;
    readonly text: string;
    readonly debt: boolean;
    /** Who counted the money and on what day; empty for a balance with no day. */
    readonly countedOn: string;
  }[];
}

type Mode = 'view' | 'renaming' | 'counting' | 'confirming';

interface CardModel {
  name: string;
  count: { currency: string; amount: string; debt: boolean };
}

const MAX_NAME_LENGTH = 100;

function emptyModel(): CardModel {
  return { name: '', count: { currency: '', amount: '', debt: false } };
}

/** An empty account is a true answer here, so 0 is no mistake. */
function parseCount(text: string, exponent: number): number | undefined {
  const parsed = parseAmount(text, exponent);
  if (parsed.ok) return parsed.minor;
  return parsed.reason === 'zero' ? 0 : undefined;
}

@Component({
  selector: 'app-account-card',
  imports: [
    FormField,
    Icon,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatInputModule,
    MatMenuModule,
  ],
  providers: [provideFormFieldDefaults()],
  templateUrl: './account-card.html',
  styleUrl: './account-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountCard {
  readonly account = input.required<AccountRow>();
  readonly currencies = input.required<readonly Currency[]>();
  /** Moves on each successful load of the list, which ends a stale alert. */
  readonly listVersion = input<unknown>(undefined);
  /** The account stays in its list: say what happened. */
  readonly changed = output<string>();
  /** The account leaves its list: say what happened and move focus off the card. */
  readonly listChanged = output<string>();
  readonly reloadRequested = output<void>();

  readonly #api = inject(StoragesApi);
  readonly #injector = inject(Injector);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #today = inject(LocalDay).day;
  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  protected readonly m = this.#i18n.text(ACCOUNTS_MESSAGES);
  protected readonly moreIcon = moreIcon;
  protected readonly accountIcon = NAV_ICONS.accounts;

  protected readonly mode = signal<Mode>('view');
  protected readonly busy = signal(false);

  readonly #model = signal(emptyModel());
  readonly #problem = linkedSignal<AlertSource<CardModel>, ApiProblem | undefined>({
    source: () => [this.#model(), this.listVersion()],
    computation: alertAfterChange,
  });
  readonly #refusedDelete = signal(false);

  protected readonly form = form(this.#model, (path) => {
    validate(path.name, ({ value }) => {
      const name = value().trim();
      if (!name) return { kind: 'name', message: this.m().enterName };
      return name.length > MAX_NAME_LENGTH
        ? { kind: 'name', message: this.m().nameTooLong(MAX_NAME_LENGTH) }
        : undefined;
    });
    validate(path.count.currency, ({ value }) =>
      this.#exponentOf(value()) === undefined
        ? { kind: 'currency', message: this.m().chooseCurrency }
        : undefined,
    );
    validate(path.count.amount, ({ value, valueOf }) => {
      const exponent = this.#exponentOf(valueOf(path.count.currency));
      if (exponent === undefined || parseCount(value(), exponent) !== undefined) return undefined;
      const message = amountErrorText(value(), exponent, this.#core());
      return message === undefined ? undefined : { kind: 'amount', message };
    });
  });

  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');
  private readonly amountInput = viewChild<ElementRef<HTMLInputElement>>('amountInput');
  private readonly confirmButton = viewChild<string, ElementRef<HTMLButtonElement>>(
    'confirmButton',
    { read: ElementRef },
  );
  private readonly menuButton = viewChild<string, ElementRef<HTMLButtonElement>>('menuButton', {
    read: ElementRef,
  });

  protected readonly nameError = computed(() => {
    const state = this.form.name();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });

  protected readonly currencyError = computed(() => {
    const state = this.form.count.currency();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });
  protected readonly amountError = computed(() => {
    const state = this.form.count.amount();
    return state.touched() ? state.errors()[0]?.message : undefined;
  });

  protected readonly errorText = computed(() => {
    const problem = this.#problem();
    if (!problem) return undefined;
    if (problem.code === 'network') return this.m().lostOnChange;
    if (problem.code === 'conflict' && this.#refusedDelete()) return this.m().deleteRefused;
    return problem.reason !== undefined || problem.code === 'conflict'
      ? problemMessage(problem, this.#core())
      : problemText(problem.code, this.#core());
  });

  protected startRename(): void {
    this.#problem.set(undefined);
    this.#model.set({ ...emptyModel(), name: this.account().name });
    this.form().reset();
    this.mode.set('renaming');
    this.#focusAfterRender(() => this.nameInput()?.nativeElement);
  }

  protected startCount(): void {
    this.#problem.set(undefined);
    const codes = this.currencies().map((currency) => currency.code);
    const shown = this.account().balances.find((balance) => codes.includes(balance.currency));
    const currency = shown?.currency ?? defaultCurrency(codes);
    this.#model.set({ ...emptyModel(), count: { currency, amount: '', debt: false } });
    this.form().reset();
    this.mode.set('counting');
    this.#focusAfterRender(() => this.amountInput()?.nativeElement);
  }

  protected askToDelete(): void {
    this.#problem.set(undefined);
    this.mode.set('confirming');
    this.#focusAfterRender(() => this.confirmButton()?.nativeElement);
  }

  protected cancel(): void {
    if (this.busy()) return;
    this.#problem.set(undefined);
    this.mode.set('view');
    this.#focusAfterRender(() => this.menuButton()?.nativeElement);
  }

  protected onRename(event: Event): void {
    event.preventDefault();
    if (this.busy()) return;
    void submit(this.form.name, {
      action: async () => {
        const done = await this.#run(() => this.#api.rename(this.account().id, this.#model().name));
        if (done) {
          this.changed.emit(this.m().renamed);
          this.#focusAfterRender(() => this.menuButton()?.nativeElement);
        }
        return undefined;
      },
      onInvalid: () => focusFirstInvalid(this.#host.nativeElement, this.#injector),
    });
  }

  protected onSetBalance(event: Event): void {
    event.preventDefault();
    if (this.busy()) return;
    void submit(this.form.count, {
      action: async () => {
        const { currency, amount, debt } = this.#model().count;
        const exponent = this.#exponentOf(currency);
        const minor = exponent === undefined ? undefined : parseCount(amount, exponent);
        if (minor === undefined) throw new Error('balance validated before submit');
        const done = await this.#run(() =>
          this.#api.setBalance(this.account().id, {
            currency,
            amountMinor: debt ? 0 - minor : minor,
            today: this.#today(),
          }),
        );
        if (done) {
          this.changed.emit(this.m().balanceSaved);
          this.#focusAfterRender(() => this.menuButton()?.nativeElement);
        }
        return undefined;
      },
      onInvalid: () => focusFirstInvalid(this.#host.nativeElement, this.#injector),
    });
  }

  protected async onArchive(): Promise<void> {
    if (this.busy()) return;
    const archived = !this.account().archived;
    const done = await this.#run(() => this.#api.setArchived(this.account().id, archived));
    if (done) this.listChanged.emit(archived ? this.m().archivedNotice : this.m().restored);
  }

  protected async onDelete(): Promise<void> {
    if (this.busy()) return;
    const done = await this.#run(() => this.#api.remove(this.account().id));
    if (done) {
      this.listChanged.emit(this.m().deleted);
      return;
    }
    this.#refusedDelete.set(true);
    this.mode.set('view');
    this.#focusAfterRender(() => this.menuButton()?.nativeElement);
  }

  #exponentOf(code: string): number | undefined {
    return exponentOf(this.currencies(), code);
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
