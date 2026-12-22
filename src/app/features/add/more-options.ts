import { ChangeDetectionStrategy, Component, inject, input, model } from '@angular/core';
import { faChevronDown } from '@fortawesome/free-solid-svg-icons';
import { I18n } from '../../core/i18n/i18n';
import { Icon } from '../../core/icon/icon';
import { ADD_MESSAGES } from './add.messages';

/** The fold for the fields a quick entry does not need. */
@Component({
  selector: 'app-more-options',
  imports: [Icon],
  templateUrl: './more-options.html',
  styleUrl: './more-options.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MoreOptions {
  readonly hint = input.required<string>();
  readonly open = model(false);

  protected readonly m = inject(I18n).text(ADD_MESSAGES);
  protected readonly chevronIcon = faChevronDown;

  protected onToggle(event: Event): void {
    if (event.target instanceof HTMLDetailsElement) this.open.set(event.target.open);
  }
}
