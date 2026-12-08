import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { aCell } from '../../../testing/api-fixtures';
import { WorkbookApi } from './workbook-api';

describe('WorkbookApi', () => {
  let api: WorkbookApi;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(WorkbookApi);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('reads the check of one period', async () => {
    const result = api.check('2026-11-16');

    httpMock.expectOne('/api/periods/2026-11-16/check').flush({ files: [], changedInApp: 0 });
    expect(await result).toEqual({ files: [], changedInApp: 0 });
  });

  it('lists cells by status and cursor, and reads one cell', async () => {
    const page = api.unsettled('dismissed', '9');
    const cell = api.cell(4);

    httpMock
      .expectOne((r) => r.urlWithParams === '/api/unsettled?status=dismissed&cursor=9')
      .flush({ items: [], nextCursor: null });
    httpMock.expectOne('/api/unsettled/4').flush(aCell({ id: 4 }));
    expect(await page).toEqual({ items: [], nextCursor: null });
    expect((await cell).id).toBe(4);
  });

  it('dismisses a cell with PATCH', async () => {
    const result = api.dismiss(4, true);

    const req = httpMock.expectOne('/api/unsettled/4');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ dismissed: true });
    req.flush(aCell({ id: 4, status: 'dismissed' }));
    expect((await result).status).toBe('dismissed');
  });

  it('turns a 409 into a conflict problem', async () => {
    const result = api.dismiss(4, true);

    httpMock
      .expectOne('/api/unsettled/4')
      .flush(
        { error: { code: 'conflict', message: 'A record was made from this cell.' } },
        { status: 409, statusText: 'Conflict' },
      );
    await expect(result).rejects.toMatchObject({ code: 'conflict' });
  });
});
