import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { aCategory, aLabel } from '../../../testing/api-fixtures';
import { NamesApi } from '../api/names-api';
import { Session } from '../auth/session';
import { I18n } from '../i18n/i18n';
import { ShownNames } from './shown-names';

const NAMES = {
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

  async function readNames(): Promise<void> {
    const names = TestBed.inject(NamesApi).names();
    http.expectOne('/api/names').flush(NAMES);
    await names;
  }

  it('translates nothing in the English view', async () => {
    await readNames();

    expect(shown.texts().translated.categories.size).toBe(0);
    expect(shown.texts().translated.labels.size).toBe(0);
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
