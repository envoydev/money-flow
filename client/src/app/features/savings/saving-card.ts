import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import type { SavingsGoal } from '../../core/api/savings-api';
import { CategoryName } from '../../core/category-name/category-name';
import { I18n } from '../../core/i18n/i18n';
import { ProgressRow } from '../../core/progress/progress-row';
import { SAVINGS_MESSAGES } from './savings.messages';

export interface GoalView {
  readonly targetText: string;
  readonly percent: number;
  readonly reached: boolean;
  readonly leftText: string;
  readonly dueText: string | null;
  readonly monthlyText: string | null;
}

export interface SavingRow {
  /** Category and currency: the server gives one line for each pair. */
  readonly key: string;
  readonly trackId: string;
  readonly category: string;
  readonly title: string;
  readonly currency: string | null;
  readonly savedText: string | null;
  readonly depositsText: string | null;
  readonly withdrawalsText: string | null;
  readonly goal: GoalView | null;
  /** What the goal form starts from. */
  readonly goalValue: SavingsGoal | null;
}

@Component({
  selector: 'app-saving-card',
  imports: [CategoryName, MatButtonModule, ProgressRow],
  templateUrl: './saving-card.html',
  styleUrl: './saving-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SavingCard {
  readonly row = input.required<SavingRow>();
  readonly busy = input(false);
  readonly goalLocked = input(false);
  readonly putIn = output();
  readonly takeOut = output();
  readonly editGoal = output();
  readonly removeGoal = output();

  protected readonly m = inject(I18n).text(SAVINGS_MESSAGES);
}
