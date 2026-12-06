import { DatePipe } from '@angular/common';
import { Component, computed, inject } from '@angular/core';

import { DatabaseService } from '../../core/db/database';
import { MetaRepository } from '../../core/repositories/meta-repository';

@Component({
  selector: 'app-database-page',
  imports: [DatePipe],
  templateUrl: './database-page.html',
  styleUrl: './database-page.scss',
})
export class DatabasePage {
  readonly #database = inject(DatabaseService);

  protected readonly info = inject(MetaRepository).info;
  protected readonly fileName = computed(() => {
    const state = this.#database.state();
    return state.kind === 'open' || state.kind === 'save-failed' ? state.name : undefined;
  });
}
