import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { type IsActiveMatchOptions, RouterLink, RouterLinkActive } from '@angular/router';
import type { IconDefinition } from '@fortawesome/free-solid-svg-icons';

import { APP_MESSAGES } from './app.messages';
import { I18n } from './core/i18n/i18n';
import { Icon } from './core/icon/icon';
import { menuIcon, plusIcon } from './core/icon/icons';

export interface NavLink {
  readonly path: string;
  readonly name: string;
  readonly icon: IconDefinition;
  readonly exact: boolean;
}

export const EXACT_PATH: IsActiveMatchOptions = {
  paths: 'exact',
  queryParams: 'ignored',
  matrixParams: 'ignored',
  fragment: 'ignored',
};

/** The bar at the bottom of a phone screen; from the tablet width up the side menu replaces it. */
@Component({
  selector: 'app-phone-bar',
  imports: [RouterLink, RouterLinkActive, Icon],
  templateUrl: './phone-bar.html',
  styleUrl: './phone-bar.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PhoneBar {
  readonly beforeAdd = input.required<readonly NavLink[]>();
  readonly afterAdd = input.required<readonly NavLink[]>();
  readonly menuOpen = input.required<boolean>();
  readonly addPressed = output();
  readonly menuPressed = output();

  protected readonly m = inject(I18n).text(APP_MESSAGES);
  protected readonly exactPath = EXACT_PATH;
  protected readonly menuIcon = menuIcon;
  protected readonly plusIcon = plusIcon;
  private readonly menuButton = viewChild.required<ElementRef<HTMLButtonElement>>('menuButton');

  focusMenuButton(): void {
    this.menuButton().nativeElement.focus();
  }
}
