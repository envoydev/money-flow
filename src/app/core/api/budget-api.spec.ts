import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { BudgetApi, type Budget } from './budget-api';

const BUDGET: Budget = {
  month: '2026-12',
  period: { start: '2026-12-16', end: '2027-01-15' },
  lines: [{ category: 'ZZ-Car', currency: 'UAH', plannedMinor: 50000, spentMinor: 1200 }],
};

describe('BudgetApi', () => {
  let api: BudgetApi;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(BudgetApi);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('reads a month and the month of a day', async () => {
    const month = api.forMonth('2026-12');
    const day = api.forDay('2027-01-10');

    httpMock.expectOne((r) => r.urlWithParams === '/api/budget?month=2026-12').flush(BUDGET);
    httpMock.expectOne((r) => r.urlWithParams === '/api/budget?day=2027-01-10').flush(BUDGET);
    expect(await month).toEqual(BUDGET);
    expect((await day).month).toBe('2026-12');
  });

  it('sets a plan with PUT', async () => {
    const input = { month: '2026-12', category: 'ZZ-Car', currency: 'UAH', amountMinor: 50000 };
    const line = api.setPlan(input);

    const req = httpMock.expectOne('/api/budget/plans');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual(input);
    req.flush(BUDGET.lines[0]);
    expect(await line).toEqual(BUDGET.lines[0]);
  });

  it('rejects a conflict with its reason', async () => {
    const line = api.setPlan({ month: '2026-12', category: 'ZZ', currency: 'XYZ', amountMinor: 1 });

    httpMock
      .expectOne('/api/budget/plans')
      .flush(
        { error: { code: 'conflict', message: 'm', reason: 'currency_unknown' } },
        { status: 409, statusText: 'Conflict' },
      );
    await expect(line).rejects.toMatchObject({ code: 'conflict', reason: 'currency_unknown' });
  });
});
