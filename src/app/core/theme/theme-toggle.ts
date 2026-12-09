import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { I18n } from '../i18n/i18n';
import { Icon } from '../icon/icon';
import { darkModeIcon, lightModeIcon } from '../icon/icons';
import { Theme } from './theme';
import { THEME_MESSAGES } from './theme.messages';

@Component({
  selector: 'app-theme-toggle',
  imports: [MatButtonModule, Icon],
  templateUrl: './theme-toggle.html',
  styleUrl: './theme-toggle.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ThemeToggle {
  readonly #theme = inject(Theme);

  protected readonly m = inject(I18n).text(THEME_MESSAGES);
  protected readonly isDark = this.#theme.isDark;
  protected readonly icon = computed(() => (this.isDark() ? lightModeIcon : darkModeIcon));

  protected toggle(): void {
    this.#theme.setMode(this.isDark() ? 'light' : 'dark');
  }
}
