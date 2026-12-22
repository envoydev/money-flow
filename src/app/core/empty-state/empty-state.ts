import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { IconDefinition } from '@fortawesome/free-solid-svg-icons';
import { Icon } from '../icon/icon';

/** What an empty page or card is for, in one sentence, with the one button of its first step inside. */
@Component({
  selector: 'app-empty-state',
  imports: [Icon],
  templateUrl: './empty-state.html',
  styleUrl: './empty-state.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmptyState {
  readonly text = input.required<string>();
  readonly icon = input<IconDefinition>();
}
