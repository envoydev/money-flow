import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { aPeriodCategory, aPeriod } from '../../../testing/api-fixtures';
import { PeriodsApi } from './periods-api';

describe('PeriodsApi', () => {
  let api: PeriodsApi;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(PeriodsApi);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('asks for the periods with the local today', async () => {
    const result = api.periods('2026-12-07');
    const body = { periods: [aPeriod()], current: { start: '2026-11-16', end: '2026-12-15' } };

    httpMock.expectOne((r) => r.urlWithParams === '/api/periods?today=2026-12-07').flush(body);
    expect(await result).toEqual(body);
  });

  it('reads the categories and the balances of one period', async () => {
    const categories = api.categories('2026-11-16');
    const balances = api.balances('2026-11-16');

    httpMock.expectOne('/api/periods/2026-11-16/categories').flush([aPeriodCategory()]);
    httpMock.expectOne('/api/periods/2026-11-16/balances').flush([]);
    expect(await categories).toEqual([aPeriodCategory()]);
    expect(await balances).toEqual([]);
  });

  it('reads the settings, and saves the start day with PUT', async () => {
    const settings = api.settings();
    const saved = api.saveSettings(1);

    httpMock
      .expectOne((r) => r.url === '/api/settings' && r.method === 'GET')
      .flush({
        periodStartDay: 16,
      });
    const put = httpMock.expectOne((r) => r.url === '/api/settings' && r.method === 'PUT');
    expect(put.request.body).toEqual({ periodStartDay: 1 });
    put.flush({ periodStartDay: 1, recordsMoved: 2 });
    expect(await settings).toEqual({ periodStartDay: 16 });
    expect(await saved).toEqual({ periodStartDay: 1, recordsMoved: 2 });
  });
});
