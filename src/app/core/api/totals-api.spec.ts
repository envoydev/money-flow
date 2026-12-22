import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TotalsApi } from './totals-api';

describe('TotalsApi', () => {
  let api: TotalsApi;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(TotalsApi);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('reads a year, written with four digits', async () => {
    const result = api.year(999);
    const body = { year: 999, months: [], totals: [] };

    httpMock.expectOne('/api/totals?year=0999').flush(body);

    expect(await result).toEqual(body);
  });
});
