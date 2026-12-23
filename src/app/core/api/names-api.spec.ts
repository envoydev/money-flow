import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { aCategory, aLabel } from '../../../testing/api-fixtures';
import { Session } from '../auth/session';
import { NamesApi } from './names-api';

describe('NamesApi', () => {
  let api: NamesApi;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(NamesApi);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('reads the names', async () => {
    const names = api.names();

    httpMock
      .expectOne('/api/names')
      .flush({ categories: [aCategory('income', 'sheet')], labels: [] });
    expect(await names).toEqual({ categories: [aCategory('income', 'sheet')], labels: [] });
  });

  it('keeps the last good answer for the user who asked', async () => {
    const session = TestBed.inject(Session);
    session.signIn({ id: 1, username: 'zz-one', name: 'ZZ One' });
    const answer = { categories: [], labels: [aLabel('ZZ-fuel')] };
    expect(api.latest()).toBeUndefined();

    const read = api.names();
    httpMock.expectOne('/api/names').flush(answer);
    await read;
    expect(api.latest()).toEqual(answer);

    const failed = api.names();
    httpMock.expectOne('/api/names').flush(null, { status: 500, statusText: 'Server Error' });
    await expect(failed).rejects.toBeDefined();
    expect(api.latest()).toEqual(answer);

    session.signOut();
    expect(api.latest()).toBeUndefined();
  });

  it('does not let an older answer replace a newer one', async () => {
    const older = api.names();
    const newer = api.names();
    const [first, second] = httpMock.match('/api/names');

    second!.flush({ categories: [], labels: [aLabel('ZZ-new')] });
    await newer;
    first!.flush({ categories: [], labels: [aLabel('ZZ-old')] });
    await older;

    expect(api.latest()?.labels).toEqual([aLabel('ZZ-new')]);
  });

  it('sends a Ukrainian name with a new category or label when there is one', async () => {
    const category = api.createCategory('ZZ-Car', 'ЗЗ-авто');
    const label = api.createLabel('ZZ-fuel', 'ЗЗ-пальне');

    const categoryReq = httpMock.expectOne('/api/categories');
    expect(categoryReq.request.body).toEqual({ name: 'ZZ-Car', nameUk: 'ЗЗ-авто' });
    categoryReq.flush({ name: 'ZZ-Car', created: true });
    const labelReq = httpMock.expectOne('/api/labels');
    expect(labelReq.request.body).toEqual({ name: 'ZZ-fuel', nameUk: 'ЗЗ-пальне' });
    labelReq.flush({ name: 'ZZ-fuel', created: true });
    await Promise.all([category, label]);
  });

  it('changes or clears a Ukrainian name with PATCH', async () => {
    const category = api.setCategoryNameUk('ZZ-Car', 'ЗЗ-авто');
    const label = api.setLabelNameUk('ZZ-fuel', null);

    const categoryReq = httpMock.expectOne('/api/categories');
    expect(categoryReq.request.method).toBe('PATCH');
    expect(categoryReq.request.body).toEqual({ name: 'ZZ-Car', nameUk: 'ЗЗ-авто' });
    categoryReq.flush({ name: 'ZZ-Car', icon: null, nameUk: 'ЗЗ-авто' });
    const labelReq = httpMock.expectOne('/api/labels');
    expect(labelReq.request.method).toBe('PATCH');
    expect(labelReq.request.body).toEqual({ name: 'ZZ-fuel', nameUk: null });
    labelReq.flush({ name: 'ZZ-fuel', nameUk: null });
    await Promise.all([category, label]);
  });

  it('creates a category with POST', async () => {
    const created = api.createCategory('ZZ-Car');

    const req = httpMock.expectOne('/api/categories');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ name: 'ZZ-Car' });
    req.flush({ name: 'ZZ-Car', created: true }, { status: 201, statusText: 'Created' });
    expect(await created).toEqual({ name: 'ZZ-Car', created: true });
  });

  it('creates a label with POST and rejects a refusal with its reason', async () => {
    const created = api.createLabel('Pot');

    const req = httpMock.expectOne('/api/labels');
    expect(req.request.body).toEqual({ name: 'Pot' });
    req.flush(
      { error: { code: 'validation_failed', message: 'm', reason: 'label_reserved' } },
      { status: 400, statusText: 'Bad Request' },
    );
    await expect(created).rejects.toEqual({
      code: 'validation_failed',
      message: 'm',
      reason: 'label_reserved',
    });
  });
});
