import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { I18n } from '../../core/i18n/i18n';
import { LanguageSwitch } from '../../core/i18n/language-switch';
import { Icon } from '../../core/icon/icon';
import { brandIcon } from '../../core/icon/icons';
import { ThemeToggle } from '../../core/theme/theme-toggle';
import { LOGIN_MESSAGES } from './login.messages';

/** The frame of the pages that work without a login: the brand, the title and the two switches. */
@Component({
  selector: 'app-login-screen',
  imports: [Icon, LanguageSwitch, ThemeToggle],
  templateUrl: './login-screen.html',
  styleUrl: './login-screen.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginScreen {
  readonly title = input.required<string>();

  protected readonly m = inject(I18n).text(LOGIN_MESSAGES);
  protected readonly brandIcon = brandIcon;
}
