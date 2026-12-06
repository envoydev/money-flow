import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';

import { AuthService } from './core/auth/auth';
import { Session } from './core/auth/session';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  readonly #auth = inject(AuthService);
  readonly #router = inject(Router);

  protected readonly user = inject(Session).user;

  protected readonly logOutFailed = signal(false);

  protected async logOut(): Promise<void> {
    const signedOut = await this.#auth.logout();
    this.logOutFailed.set(!signedOut);
    if (signedOut) await this.#router.navigateByUrl('/login');
  }
}
