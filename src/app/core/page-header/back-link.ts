import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink, type UrlTree } from '@angular/router';
import { Icon } from '../icon/icon';
import { backIcon } from '../icon/icons';

/** A real link to the parent page, so it also works on a page opened from a bookmark. */
@Component({
  selector: 'app-back-link',
  imports: [Icon, RouterLink],
  templateUrl: './back-link.html',
  styleUrl: './back-link.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BackLink {
  readonly to = input.required<string | UrlTree>();
  readonly text = input.required<string>();

  protected readonly backIcon = backIcon;
}
