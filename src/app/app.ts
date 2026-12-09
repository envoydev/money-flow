import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import {
  type IsActiveMatchOptions,
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { filter } from 'rxjs';

import { APP_MESSAGES } from './app.messages';
import { AuthService } from './core/auth/auth';
import { Session } from './core/auth/session';
import { I18n } from './core/i18n/i18n';
import { LanguageSwitch } from './core/i18n/language-switch';
import { Icon } from './core/icon/icon';
import { NAV_ICONS, brandIcon, logOutIcon, menuIcon } from './core/icon/icons';
import { ThemeToggle } from './core/theme/theme-toggle';

type NavKey = keyof typeof NAV_ICONS;

const NAV: readonly { readonly key: NavKey; readonly path: string }[] = [
  { key: 'period', path: '/' },
  { key: 'income', path: '/block/income' },
  { key: 'expected', path: '/expected' },
  { key: 'history', path: '/history' },
  { key: 'add', path: '/records/new' },
  { key: 'budget', path: '/budget' },
  { key: 'categories', path: '/categories' },
  { key: 'check', path: '/check' },
  { key: 'year', path: '/year' },
  { key: 'storages', path: '/storages' },
  { key: 'settings', path: '/settings' },
];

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
    LanguageSwitch,
    ThemeToggle,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  readonly #auth = inject(AuthService);
  readonly #router = inject(Router);
  readonly #session = inject(Session);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #injector = inject(Injector);
  #lastPath: string | undefined;

  protected readonly m = inject(I18n).text(APP_MESSAGES);
  protected readonly brandIcon = brandIcon;
  protected readonly menuIcon = menuIcon;
  protected readonly logOutIcon = logOutIcon;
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
  protected readonly checkingSession = computed(() => this.#session.state().kind === 'unknown');

  protected readonly logOutFailed = signal(false);

  constructor() {
    this.#router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe((event) => {
        this.menuOpen.set(false);
        const path = pathOf(event.urlAfterRedirects);
        // A query-only change (the month links) keeps focus on the link the user pressed.
        if (this.#lastPath !== undefined && path !== this.#lastPath) {
          afterNextRender(() => this.#focusPageHeading(), { injector: this.#injector });
        }
        this.#lastPath = path;
      });
  }

  protected toggleMenu(): void {
    this.menuOpen.update((open) => !open);
  }

  protected async logOut(): Promise<void> {
    const signedOut = await this.#auth.logout();
    this.logOutFailed.set(!signedOut);
    if (signedOut) await this.#router.navigateByUrl('/login');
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
