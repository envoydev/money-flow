import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { AddOpener, type AddRequest, type PageAddRequest } from '../add-opener';
import { CORE_MESSAGES } from '../core.messages';
import { focusAfterRenderIfLost } from '../focus';
import { I18n } from '../i18n/i18n';
import { Icon } from '../icon/icon';
import { nextIcon, plusIcon, previousIcon } from '../icon/icons';
import { anyFailed, reloadFailed } from '../load-failed/failed-reads';
import { LoadFailed } from '../load-failed/load-failed';
import { periodRange } from '../period/period';
import { injectPeriodSelection } from '../period/period-selection';
import { BackLink } from './back-link';
import { PAGE_HEADER_MESSAGES } from './page-header.messages';

export interface BackLinkTarget {
  readonly to: string;
  readonly text: string;
}

@Component({
  selector: 'app-page-header',
  imports: [BackLink, Icon, LoadFailed, MatButtonModule, RouterLink],
  templateUrl: './page-header.html',
  styleUrl: './page-header.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PageHeader {
  readonly title = input.required<string>();
  /** A page of no period (Settings) turns the switcher off. */
  readonly withPeriod = input(true);
  /** What the Add form starts with on this page. */
  readonly addRequest = input<PageAddRequest>({});
  /** The parent page of an inner page; a menu page names none. */
  readonly back = input<BackLinkTarget>();

  readonly #i18n = inject(I18n);
  readonly #core = this.#i18n.text(CORE_MESSAGES);
  readonly #selection = injectPeriodSelection(this.withPeriod);
  readonly #opener = inject(AddOpener);

  protected readonly m = this.#i18n.text(PAGE_HEADER_MESSAGES);
  protected readonly previousIcon = previousIcon;
  protected readonly nextIcon = nextIcon;
  protected readonly plusIcon = plusIcon;

  /** The arrow pressed last. At the last period it turns into a disabled button and loses the focus. */
  readonly #pressed = signal<
    { readonly way: 'previous' | 'next'; readonly from: string | undefined } | undefined
  >(undefined);

  /** The page's request with the shown period; the current one is left out, as today is in it. */
  readonly #request = computed<Partial<AddRequest>>(() => {
    const own = this.addRequest();
    const { period: named, ...rest } = own;
    const period = 'period' in own ? named : this.#selection.elsewhere();
    return period === undefined ? rest : { ...rest, period };
  });

  protected readonly range = computed(() => {
    const found = this.#selection.periods().find((p) => p.start === this.#selection.start());
    return found ? periodRange(found.start, found.end, this.#core()) : '';
  });

  /** With no start the page itself shows the failed list in place of its content. */
  protected readonly periodsFailed = computed(
    () => anyFailed(this.#selection.list) && this.#selection.start() !== undefined,
  );

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const injector = inject(Injector);
    inject(DestroyRef).onDestroy(this.#opener.offer(this.#request));
    effect(() => {
      const pressed = this.#pressed();
      if (pressed === undefined || pressed.from === this.#selection.start()) return;
      this.#pressed.set(undefined);
      const more = pressed.way === 'previous' ? this.previous() : this.next();
      if (more === undefined) focusAfterRenderIfLost(host, injector, '.switcher a');
    });
  }

  protected press(way: 'previous' | 'next'): void {
    this.#pressed.set({ way, from: this.#selection.start() });
  }

  protected retryPeriods(): void {
    reloadFailed(this.#selection.list);
  }

  protected openAdd(): void {
    this.#opener.open(this.#request());
  }

  /** Periods come newest first. */
  protected readonly previous = computed(() =>
    this.#selection.periods().find((p) => p.start < (this.#selection.start() ?? '')),
  );
  protected readonly next = computed(() => {
    const at = this.#selection.start();
    return at === undefined
      ? undefined
      : this.#selection
          .periods()
          .filter((p) => p.start > at)
          .at(-1);
  });
}
