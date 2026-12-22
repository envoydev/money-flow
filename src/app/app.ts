import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import {
  type IsActiveMatchOptions,
  NavigationEnd,
  NavigationSkipped,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { filter } from 'rxjs';

import { APP_MESSAGES } from './app.messages';
import { AddOpener, type AddRequest } from './core/add-opener';
import { AuthService } from './core/auth/auth';
import { Session } from './core/auth/session';
import { I18n } from './core/i18n/i18n';
import { Icon } from './core/icon/icon';
import { NAV_ICONS, brandIcon, logOutIcon, menuIcon, plusIcon } from './core/icon/icons';
import { ThemeToggle } from './core/theme/theme-toggle';

type NavKey = keyof typeof NAV_ICONS;

const NAV: readonly { readonly key: NavKey; readonly path: string }[] = [
  { key: 'home', path: '/' },
  { key: 'transactions', path: '/transactions' },
  { key: 'budget', path: '/budget' },
  { key: 'bills', path: '/bills' },
  { key: 'accounts', path: '/accounts' },
  { key: 'savings', path: '/savings' },
  { key: 'reports', path: '/reports' },
  { key: 'settings', path: '/settings' },
];

const TABLET_WIDTH = 600;
const BAR_BEFORE_ADD: readonly NavKey[] = ['home', 'transactions'];
const BAR_AFTER_ADD: readonly NavKey[] = ['budget'];

function pathOf(url: string): string {
  return url.split(/[?#]/, 1)[0] ?? url;
}

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatButtonModule,
    MatProgressBarModule,
    Icon,
    ThemeToggle,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  host: { '(keydown.escape)': 'closeMenu()', '(window:resize)': 'onResize()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  readonly #auth = inject(AuthService);
  readonly #router = inject(Router);
  readonly #session = inject(Session);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #opener = inject(AddOpener);
  #addShown = false;
  #lastPath: string | undefined;

  protected readonly m = inject(I18n).text(APP_MESSAGES);
  protected readonly brandIcon = brandIcon;
  protected readonly menuIcon = menuIcon;
  protected readonly logOutIcon = logOutIcon;
  protected readonly plusIcon = plusIcon;
  protected readonly menuOpen = signal(false);
  protected readonly user = this.#session.user;
  protected readonly initial = computed(
    () => this.user()?.name.trim().charAt(0).toUpperCase() ?? '',
  );
  protected readonly exactPath: IsActiveMatchOptions = {
    paths: 'exact',
    queryParams: 'ignored',
    matrixParams: 'ignored',
    fragment: 'ignored',
  };
  protected readonly links = computed(() =>
    NAV.map((link) => ({
      ...link,
      name: this.m().nav[link.key],
      icon: NAV_ICONS[link.key],
      exact: link.path === '/',
    })),
  );
  protected readonly barBeforeAdd = computed(() =>
    this.links().filter((link) => BAR_BEFORE_ADD.includes(link.key)),
  );
  protected readonly barAfterAdd = computed(() =>
    this.links().filter((link) => BAR_AFTER_ADD.includes(link.key)),
  );
  protected readonly checkingSession = computed(() => this.#session.state().kind === 'unknown');

  protected readonly logOutFailed = signal(false);
  private readonly sideMenu = viewChild<ElementRef<HTMLElement>>('sideMenu');
  private readonly menuButton = viewChild<ElementRef<HTMLButtonElement>>('menuButton');

  constructor() {
    effect(() => {
      const request = this.#opener.request();
      if (request) untracked(() => void this.#showAddDialog(request));
    });
    this.#router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd || event instanceof NavigationSkipped),
        takeUntilDestroyed(),
      )
      .subscribe((event) => {
        this.closeMenu();
        if (event instanceof NavigationSkipped) return;
        const path = pathOf(event.urlAfterRedirects);
        // A query-only change (the month links) keeps focus on the link the user pressed.
        if (this.#lastPath !== undefined && path !== this.#lastPath) {
          afterNextRender(() => this.#focusPageHeading(), { injector: this.#injector });
        }
        this.#lastPath = path;
      });
  }

  protected toggleMenu(): void {
    if (this.menuOpen()) {
      this.closeMenu();
      return;
    }
    this.menuOpen.set(true);
    afterNextRender(() => this.sideMenu()?.nativeElement.querySelector('a')?.focus(), {
      injector: this.#injector,
    });
  }

  protected closeMenu(): void {
    if (!this.menuOpen()) return;
    this.menuOpen.set(false);
    this.menuButton()?.nativeElement.focus();
  }

  /** From the tablet width up the menu always shows, so the page beside it must answer again. */
  protected onResize(): void {
    if (window.innerWidth >= TABLET_WIDTH) this.menuOpen.set(false);
  }

  protected async logOut(): Promise<void> {
    const signedOut = await this.#auth.logout();
    this.logOutFailed.set(!signedOut);
    if (signedOut) await this.#router.navigateByUrl('/login');
  }

  protected openAdd(): void {
    this.#opener.open();
  }

  async #showAddDialog(request: AddRequest): Promise<void> {
    if (this.#addShown) return;
    this.#addShown = true;
    try {
      const { openAddDialog } = await import('./features/add/add-dialog');
      await openAddDialog(this.#injector, request);
    } finally {
      this.#addShown = false;
      this.#opener.close();
    }
  }

  protected backToTop(): void {
    window.scrollTo({ top: 0 });
    this.#focusPageHeading();
  }

  #focusPageHeading(): void {
    const heading = this.#host.nativeElement.querySelector<HTMLElement>('main h1');
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}
