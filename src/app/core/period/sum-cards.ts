import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { SumCard } from './period';

@Component({
  selector: 'app-sum-cards',
  templateUrl: './sum-cards.html',
  styleUrl: './sum-cards.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SumCards {
  readonly cards = input.required<readonly SumCard[]>();
  readonly label = input.required<string>();
}
