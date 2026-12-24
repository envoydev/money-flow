import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  ErrorHandler,
  InjectionToken,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import {
  NavigationEnd,
  NavigationError,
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
import { NAV_ICONS, brandIcon, logOutIcon } from './core/icon/icons';
import { LoadFailed } from './core/load-failed/load-failed';
import { ThemeToggle } from './core/theme/theme-toggle';
import { EXACT_PATH, PhoneBar } from './phone-bar';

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

const SIGNED_OUT_PATHS: readonly string[] = ['/login', '/forgot-password', '/reset-password'];
const TABLET_WIDTH = 600;
const BAR_BEFORE_ADD: readonly NavKey[] = ['home', 'transactions'];
const BAR_AFTER_ADD: readonly NavKey[] = ['budget'];

/** The Add form is its own chunk, as each page is: its load can fail with the connection or after a new version. */
export const ADD_DIALOG = new InjectionToken('add-dialog', {
  providedIn: 'root',
  factory: () => () => import('./features/add/add-dialog'),
});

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
    LoadFailed,
    ThemeToggle,
    PhoneBar,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  host: { '(keydown.escape)': 'closeMenu()', '(window:resize)': 'onResize()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  readonly #auth = inject(AuthService);
  readonly #errorHandler = inject(ErrorHandler);
  readonly #router = inject(Router);
  readonly #session = inject(Session);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  readonly #opener = inject(AddOpener);
  readonly #loadAddDialog = inject(ADD_DIALOG);
  #addShown = false;

  protected readonly m = inject(I18n).text(APP_MESSAGES);
  protected readonly brandIcon = brandIcon;
  protected readonly logOutIcon = logOutIcon;
  protected readonly menuOpen = signal(false);
  protected readonly user = this.#session.user;
  protected readonly initial = computed(
    () => this.user()?.name.trim().charAt(0).toUpperCase() ?? '',
  );
  protected readonly exactPath = EXACT_PATH;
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

  protected readonly unreachable = computed(() => this.#session.state().kind === 'unreachable');

  /** Reset by a change of the user here, and by a change of the address in the constructor. */
  protected readonly logOutFailed = linkedSignal({
    source: this.#session.user,
    computation: () => false,
  });
  /** A page or the Add form: the chunk did not arrive. */
  protected readonly notLoaded = signal(false);
  /** The address of the page on the screen; '' once 'Try again' has run before any page opened. */
  readonly #path = signal<string | undefined>(undefined);
  /** A signed-out user sees only the pages that need no login, even while a chunk does not arrive. */
  protected readonly pageHidden = computed(
    () =>
      this.#session.state().kind === 'signed-out' && !SIGNED_OUT_PATHS.includes(this.#path() ?? ''),
  );
  private readonly sideMenu = viewChild<ElementRef<HTMLElement>>('sideMenu');
  private readonly phoneBar = viewChild(PhoneBar);

  constructor() {
    effect(() => {
      const request = this.#opener.request();
      if (request) untracked(() => void this.#showAddDialog(request));
    });
    this.#router.events
      .pipe(
        filter(
          (event) =>
            event instanceof NavigationEnd ||
            event instanceof NavigationSkipped ||
            event instanceof NavigationError,
        ),
        takeUntilDestroyed(),
      )
      .subscribe((event) => {
        this.closeMenu();
        if (event instanceof NavigationSkipped) return;
        // A guard's refusal and a cancel are other events, so this is a page that did not load.
        if (event instanceof NavigationError) {
          // The navigation resolves instead of rejecting, so nothing else would log it.
          this.#errorHandler.handleError(event.error);
          this.notLoaded.set(true);
          // The hidden page had the focus or the log out button did: the shell's title takes it.
          if (this.pageHidden()) {
            afterNextRender(() => this.#focusPageHeading(), { injector: this.#injector });
          }
          return;
        }
        this.logOutFailed.set(false);
        this.notLoaded.set(false);
        const path = pathOf(event.urlAfterRedirects);
        const lastPath = this.#path();
        // A query-only change (the month links) keeps focus on the link the user pressed.
        if (lastPath !== undefined && path !== lastPath) {
          afterNextRender(() => this.#focusPageHeading(), { injector: this.#injector });
        }
        this.#path.set(path);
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
    this.phoneBar()?.focusMenuButton();
  }

  /** From the tablet width up the menu always shows, so the page beside it must answer again. */
  protected onResize(): void {
    if (window.innerWidth >= TABLET_WIDTH) this.menuOpen.set(false);
  }

  protected async logOut(): Promise<void> {
    const signedOut = await this.#auth.logout();
    this.logOutFailed.set(!signedOut);
    if (signedOut) {
      await this.#router.navigateByUrl('/login');
    } else {
      // On a phone the open menu covers the alert.
      this.closeMenu();
    }
  }

  protected retrySession(): void {
    // No page has opened yet, so the one the retry opens counts as new and its heading takes the focus.
    this.#path.set('');
    void this.#auth.retry();
  }

  protected openAdd(): void {
    this.#opener.openFromPage();
  }

  async #showAddDialog(request: AddRequest): Promise<void> {
    if (this.#addShown) return;
    this.#addShown = true;
    try {
      this.notLoaded.set(false);
      const chunk = await this.#loadAddDialog().catch((error: unknown) => {
        this.#errorHandler.handleError(error);
        return undefined;
      });
      if (chunk === undefined) {
        this.notLoaded.set(true);
        // On a phone the open menu covers the alert.
        this.closeMenu();
        return;
      }
      await chunk.openAddDialog(this.#injector, request);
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
