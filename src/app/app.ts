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
import { MatToolbarModule } from '@angular/material/toolbar';
import {
  type IsActiveMatchOptions,
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { filter } from 'rxjs';

import { AuthService } from './core/auth/auth';
import { Session } from './core/auth/session';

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
    MatToolbarModule,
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

  protected readonly user = this.#session.user;
  protected readonly exactPath: IsActiveMatchOptions = {
    paths: 'exact',
    queryParams: 'ignored',
    matrixParams: 'ignored',
    fragment: 'ignored',
  };
  protected readonly links = [
    { path: '/block/income', name: 'Income' },
    { path: '/expected', name: 'Expected' },
    { path: '/history', name: 'History' },
    { path: '/records/new', name: 'Add' },
    { path: '/check', name: 'Check' },
    { path: '/year', name: 'Year' },
    { path: '/storages', name: 'Storages' },
    { path: '/settings', name: 'Settings' },
  ] as const;
  protected readonly checkingSession = computed(() => this.#session.state().kind === 'unknown');

  protected readonly logOutFailed = signal(false);

  constructor() {
    this.#router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe((event) => {
        const path = pathOf(event.urlAfterRedirects);
        // A query-only change (the month links) keeps focus on the link the user pressed.
        if (this.#lastPath !== undefined && path !== this.#lastPath) {
          afterNextRender(() => this.#focusPageHeading(), { injector: this.#injector });
        }
        this.#lastPath = path;
      });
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
