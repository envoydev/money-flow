import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { CORE_MESSAGES } from '../core.messages';
import { I18n } from '../i18n/i18n';
import { RefocusHeading } from './refocus-heading';

/** Stands in the place of what a failed read would show, with the way to ask for it again. */
@Component({
  selector: 'app-load-failed',
  imports: [MatButtonModule, RefocusHeading],
  templateUrl: './load-failed.html',
  styleUrl: './load-failed.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoadFailed {
  readonly text = input<string>();
  readonly retry = output();

  protected readonly core = inject(I18n).text(CORE_MESSAGES);
}
