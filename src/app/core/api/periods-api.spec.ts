import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { aBlock, aPeriod } from '../../../testing/api-fixtures';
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

  it('reads the blocks and the balances of one period', async () => {
    const blocks = api.blocks('2026-11-16');
    const balances = api.balances('2026-11-16');

    httpMock.expectOne('/api/periods/2026-11-16/blocks').flush([aBlock()]);
    httpMock.expectOne('/api/periods/2026-11-16/balances').flush([]);
    expect(await blocks).toEqual([aBlock()]);
    expect(await balances).toEqual([]);
  });

  it('reads the names and the settings, and saves the start day with PUT', async () => {
    const names = api.names();
    const settings = api.settings();
    const saved = api.saveSettings(1);

    httpMock.expectOne('/api/names').flush({ blocks: ['income'], labels: [] });
    httpMock
      .expectOne((r) => r.url === '/api/settings' && r.method === 'GET')
      .flush({
        periodStartDay: 16,
      });
    const put = httpMock.expectOne((r) => r.url === '/api/settings' && r.method === 'PUT');
    expect(put.request.body).toEqual({ periodStartDay: 1 });
    put.flush({ periodStartDay: 1, recordsMoved: 2 });
    expect(await names).toEqual({ blocks: ['income'], labels: [] });
    expect(await settings).toEqual({ periodStartDay: 16 });
    expect(await saved).toEqual({ periodStartDay: 1, recordsMoved: 2 });
  });
});
