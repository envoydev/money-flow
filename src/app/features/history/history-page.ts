import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { injectMoneyNames } from '../../core/api/reference-api';
import { RecordList } from '../../core/record-list/record-list';
import { injectRecordPages } from '../../core/record-list/record-pages';

@Component({
  selector: 'app-history-page',
  imports: [MatButtonModule, RecordList],
  templateUrl: './history-page.html',
  styleUrl: './history-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HistoryPage {
  protected readonly money = injectMoneyNames();
  protected readonly pages = injectRecordPages(() => ({}));
}
