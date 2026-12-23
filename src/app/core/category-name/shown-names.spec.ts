import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { aCategory, aLabel } from '../../../testing/api-fixtures';
import { NamesApi } from '../api/names-api';
import type { Names } from '../api/api-types';
import { Session } from '../auth/session';
import { I18n } from '../i18n/i18n';
import { ShownNames } from './shown-names';

const NAMES: Names = {
  categories: [aCategory('ZZ-car', 'custom', null, 'ЗЗ-авто'), aCategory('ZZ-home')],
  labels: [aLabel('ZZ-fuel', 'ЗЗ-пальне'), aLabel('ZZ-rent')],
};

describe('ShownNames', () => {
  let http: HttpTestingController;
  let shown: ShownNames;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    shown = TestBed.inject(ShownNames);
    TestBed.inject(Session).signIn({ id: 1, username: 'zz-one', name: 'ZZ One' });
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
  });

  async function readNames(answer: Names = NAMES): Promise<void> {
    const names = TestBed.inject(NamesApi).names();
    http.expectOne('/api/names').flush(answer);
    await names;
  }

  it('holds only the names with a Cyrillic stored name in the English view', async () => {
    await readNames({
      categories: [...NAMES.categories, aCategory('ЗЗ-Зразок', 'custom', null, 'ЗЗ-Авто')],
      labels: [...NAMES.labels, aLabel('ЗЗ-бензин', 'ЗЗ-пальне'), aLabel('ЗЗ-дім')],
    });

    expect([...shown.texts().translated.categories]).toEqual([['ЗЗ-Зразок', 'ЗЗ-Авто']]);
    expect([...shown.texts().translated.labels]).toEqual([['ЗЗ-бензин', 'ЗЗ-пальне']]);
    expect(shown.texts().noCategory).toBe('No category');
  });

  it('says which language it is in', () => {
    expect(shown.texts().translated.lang).toBe('en');
    TestBed.inject(I18n).setLang('uk');
    expect(shown.texts().translated.lang).toBe('uk');
  });

  it('holds the names that have a Ukrainian one in the Ukrainian view', async () => {
    TestBed.inject(I18n).setLang('uk');
    expect(shown.texts().translated.categories.size).toBe(0);

    await readNames();

    expect([...shown.texts().translated.categories]).toEqual([['ZZ-car', 'ЗЗ-авто']]);
    expect([...shown.texts().translated.labels]).toEqual([['ZZ-fuel', 'ЗЗ-пальне']]);
    expect(shown.texts().noCategory).toBe('Без категорії');
  });

  it('does not name things for the next user with the names of the last one', async () => {
    TestBed.inject(I18n).setLang('uk');
    await readNames();

    TestBed.inject(Session).signIn({ id: 2, username: 'zz-two', name: 'ZZ Two' });

    expect(shown.texts().translated.categories.size).toBe(0);
  });
});
