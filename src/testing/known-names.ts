import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Names } from '../app/core/api/api-types';
import { NamesApi } from '../app/core/api/names-api';

/** Answers one read of the names, as when a page has read them already. */
export async function knowNames(names: Partial<Names>): Promise<void> {
  const read = TestBed.inject(NamesApi).names();
  TestBed.inject(HttpTestingController)
    .expectOne('/api/names')
    .flush({ categories: [], labels: [], ...names });
  await read;
}
