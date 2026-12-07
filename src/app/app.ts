import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { AuthService } from './core/auth/auth';
import { Session } from './core/auth/session';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatButtonModule, MatToolbarModule],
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
