import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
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

    httpMock.expectOne('/api/names').flush({ blocks: ['income'], labels: [] });
    expect(await names).toEqual({ blocks: ['income'], labels: [] });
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
